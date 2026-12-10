import { v4 as uuidv4 } from 'uuid'

import type { TaskSource } from '../../../types/chat'
import type { ChatMessage, ChatUserMessage } from '../../../types/chat'
import type { ChatModel } from '../../../types/chat-model.types'
import type {
  LLMProvider,
  LLMProviderApiType,
} from '../../../types/provider.types'
import { ToolCallResponseStatus } from '../../../types/tool-call.types'
import { collectTotalAssistantUsage } from '../../../utils/chat/llmUsage'
import { formatErrorMessageWithCauses } from '../../../utils/error-message'
import type { BaseLLMProvider } from '../../llm/base'
import {
  type YoloAgentEvent,
  conversationStateToEvents,
  createEmptySnapshotTracker,
} from '../agent-api'
import { backgroundTaskCompletionBus } from '../background-task/completion-bus'
import { resolveAutoContextCompactionInput } from '../compaction'
import { liveTaskStreamBus } from '../live-stream/taskStreamBus'
import type {
  AgentConversationState,
  AgentRunActivity,
  AgentSessionService,
} from '../service'
import type { AgentRuntimeLoopConfig, AgentRuntimeRunInput } from '../types'

import {
  SUBAGENT_MAX_AUTO_ITERATIONS,
  buildSubagentSystemPrompt,
} from './constants'
import type { SubagentParentContext } from './parent-context'
import { subagentTaskRegistry } from './task-registry'
import { filterAllowedToolsForSubagent } from './tool-filter'
import { countToolUses, hasUnresolvedApproval } from './transcript-summary'
import type {
  SubagentAcceptedResult,
  SubagentResult,
  SubagentTaskRecord,
} from './types'

export type RunSubagentParams = {
  description: string
  prompt: string
  conversationId: string
  source: TaskSource
  parent: SubagentParentContext
  childModel: {
    providerClient: BaseLLMProvider<LLMProvider>
    model: ChatModel
    apiType?: LLMProviderApiType | null
  }
  signal?: AbortSignal
}

/**
 * A paused parallel tool batch may contain a mixture of calls that are still
 * awaiting a decision and calls that the user already approved but are still
 * executing. The subagent must not continue until every call in that batch
 * has reached a terminal response.
 */
export function hasUnsettledApprovalBatch(messages: ChatMessage[]): boolean {
  const last = messages.at(-1)
  if (!last || last.role !== 'tool') return false
  return last.toolCalls.some(
    (toolCall) =>
      toolCall.response.status === ToolCallResponseStatus.PendingApproval ||
      toolCall.response.status === ToolCallResponseStatus.AwaitingUserInput ||
      toolCall.response.status === ToolCallResponseStatus.Running,
  )
}

/** Auto-reject window for paused subagent tool calls. */
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000

const APPROVAL_TIMEOUT_REASON =
  'Tool approval timed out: the user did not respond within 5 minutes, so this call was auto-rejected. Try a different approach or summarise the situation in your final reply so the user can take over.'

/**
 * Reject every call of the paused batch that still waits for the user. The
 * 5-minute fallback for a subagent nobody answers: rejecting the whole batch
 * rather than one call, since the model's best move is usually to abandon it
 * and re-plan, and the reason says why so it can.
 */
export function rejectPendingApprovals(
  agentService: Pick<AgentSessionService, 'getState' | 'rejectToolCall'>,
  taskId: string,
): void {
  const last = agentService.getState(taskId).messages.at(-1)
  if (!last || last.role !== 'tool') return
  for (const toolCall of last.toolCalls) {
    if (toolCall.response.status === ToolCallResponseStatus.PendingApproval) {
      agentService.rejectToolCall({
        conversationId: taskId,
        toolCallId: toolCall.request.id,
        reason: APPROVAL_TIMEOUT_REASON,
      })
    }
  }
}

function extractLastAssistantText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role === 'assistant' && message.content.trim().length > 0) {
      return message.content.trim()
    }
  }
  return ''
}

function appendActivityLine(lines: string[], toolCallId: string, line: string) {
  lines.push(line)
  liveTaskStreamBus.push({
    type: 'stderr',
    toolCallId,
    chunk: `${line}\n`,
    ts: Date.now(),
  })
}

function projectSubagentEvent({
  event,
  parentToolCallId,
  activityLines,
}: {
  event: YoloAgentEvent
  parentToolCallId: string
  activityLines: string[]
}): string | undefined {
  if (event.type === 'state') {
    if (event.status === 'running') {
      liveTaskStreamBus.push({
        type: 'status',
        toolCallId: parentToolCallId,
        status: 'running',
      })
    }
    return undefined
  }

  if (event.type === 'tool') {
    appendActivityLine(
      activityLines,
      parentToolCallId,
      `[tool] ${event.name} ${event.status}`,
    )
    return undefined
  }

  if (event.type === 'completed') {
    if (event.text) {
      liveTaskStreamBus.push({
        type: 'stdout',
        toolCallId: parentToolCallId,
        chunk: event.text,
        ts: Date.now(),
      })
    }
    appendActivityLine(activityLines, parentToolCallId, '[state] completed')
    liveTaskStreamBus.push({
      type: 'status',
      toolCallId: parentToolCallId,
      status: 'done',
    })
    return event.text
  }

  if (event.type === 'error') {
    appendActivityLine(
      activityLines,
      parentToolCallId,
      `[error] ${event.message}`,
    )
    liveTaskStreamBus.push({
      type: 'status',
      toolCallId: parentToolCallId,
      status: 'done',
    })
  }

  return undefined
}

/**
 * Resolves once the subagent's conversation satisfies `predicate` — checked
 * against its current state first, then on every state the service
 * publishes — or once the task is aborted.
 */
function waitForConversation(
  agentService: AgentSessionService,
  taskId: string,
  signal: AbortSignal,
  predicate: (state: AgentConversationState) => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    let unsubscribe: (() => void) | null = null
    const finish = () => {
      if (settled) return
      settled = true
      unsubscribe?.()
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
    unsubscribe = agentService.subscribe(taskId, (state) => {
      if (predicate(state)) finish()
    })
    if (settled) unsubscribe()
  })
}

/**
 * Runs a delegated task as a headless conversation of the session service,
 * keyed by its task id — the same kind of conversation `AgentRunApi` runs for
 * modules. The service owns everything a conversation's run needs: state
 * publishing (token deltas stay in the assistant render stream, snapshots
 * only at semantic boundaries), tool approvals, and the background-activity
 * summary. What is left here is what makes it a subagent: driving the turn
 * through approval pauses, and handing the outcome back to the parent.
 */
async function runChildAgent(
  record: SubagentTaskRecord,
  parent: SubagentParentContext,
  childModel: RunSubagentParams['childModel'],
  agentService: AgentSessionService,
): Promise<void> {
  const startedAt = record.createdAt
  const taskId = record.taskId
  const childUserMessage: ChatUserMessage = {
    role: 'user',
    id: uuidv4(),
    content: null,
    promptContent: record.prompt,
    mentionables: [],
  }

  const loopConfig: AgentRuntimeLoopConfig = {
    maxAutoIterations: SUBAGENT_MAX_AUTO_ITERATIONS,
  }
  const activity: AgentRunActivity = { kind: 'subagent', title: record.title }
  const abortSignal = record.abortController.signal
  const parentToolCallId = record.source.toolCallId
  const activityLines: string[] = []
  let previous = createEmptySnapshotTracker()

  liveTaskStreamBus.push({
    type: 'status',
    toolCallId: parentToolCallId,
    status: 'starting',
  })
  appendActivityLine(activityLines, parentToolCallId, '[state] starting')

  const runInput: AgentRuntimeRunInput = {
    providerClient: childModel.providerClient,
    model: childModel.model,
    apiType: childModel.apiType,
    messages: [childUserMessage],
    requestMessages: [childUserMessage],
    conversationId: taskId,
    sourceUserMessageId: childUserMessage.id,
    assistantId: parent.assistantId,
    requestContextBuilder: parent.requestContextBuilder,
    mcpManager: parent.mcpManager,
    allowedToolNames: filterAllowedToolsForSubagent(parent.allowedToolNames),
    toolPreferences: parent.toolPreferences,
    builtinCapabilityPreferences: parent.builtinCapabilityPreferences,
    toolServerPreferences: parent.toolServerPreferences,
    workspaceScope: parent.workspaceScope,
    allowedSkillPaths: parent.allowedSkillPaths,
    reasoningLevel: parent.reasoningLevel,
    requestParams: parent.requestParams,
    abortSignal,
    runKind: {
      kind: 'subagent',
      systemPrompt: buildSubagentSystemPrompt(parent.modeEnvironmentPrompt),
    },
    toolApprovalConversationId: parent.conversationId,
    isToolApprovalBypassed: parent.isToolApprovalBypassed,
    capabilityOverrides: parent.capabilityOverrides,
    vaultPathBoundary: parent.vaultPathBoundary,
    // Not `modeEnvironmentPrompt` as well: it is already folded into the
    // subagent prompt above, and the section pipeline is skipped for this run.
    runtimeMode: parent.runtimeMode,
    autoContextCompaction: resolveAutoContextCompactionInput({
      settings: parent.mcpManager.getSettingsSnapshot(),
      model: childModel.model,
    }),
  }
  const run = (input: AgentRuntimeRunInput) =>
    agentService.run({
      conversationId: taskId,
      input,
      loopConfig,
      persistState: false,
      activity,
    })

  // Structural states only: the service keeps token deltas out of them, so
  // this projects tool activity at message boundaries, never per token.
  const unsubscribe = agentService.subscribe(
    taskId,
    (state) => {
      const nextEvents = conversationStateToEvents({
        // Each pause for approval settles a run; the subagent itself is
        // still running until this driver says otherwise.
        state: {
          ...state,
          status: abortSignal.aborted ? 'aborted' : 'running',
        },
        sourceUserMessageId: childUserMessage.id,
        previous,
      })
      previous = nextEvents.nextTracker
      for (const event of nextEvents.events) {
        projectSubagentEvent({ event, parentToolCallId, activityLines })
      }
    },
    { emitCurrent: false },
  )

  try {
    await run(runInput)
    while (!abortSignal.aborted) {
      const settled = agentService.getState(taskId)
      if (settled.status === 'error') {
        throw new Error(settled.errorMessage ?? 'Subagent run failed.')
      }
      if (!hasUnresolvedApproval(settled.messages)) break

      // Paused on a call that needs the user. Wait until every call of the
      // batch is decided and done, giving up after the timeout.
      const timeoutHandle = setTimeout(
        () => rejectPendingApprovals(agentService, taskId),
        APPROVAL_TIMEOUT_MS,
      )
      try {
        await waitForConversation(
          agentService,
          taskId,
          abortSignal,
          (state) => !hasUnsettledApprovalBatch(state.messages),
        )
      } finally {
        clearTimeout(timeoutHandle)
      }
      if (abortSignal.aborted) break

      // Approving the batch's last call carries the turn on by itself
      // (`approveToolCall`); rejecting it leaves the turn to this driver.
      if (agentService.isRunning(taskId)) {
        await waitForConversation(
          agentService,
          taskId,
          abortSignal,
          (state) => state.status !== 'running',
        )
        continue
      }
      await run({
        ...runInput,
        messages: agentService.getState(taskId).messages,
        requestMessages: undefined,
      })
    }

    const finalMessages = agentService.getState(taskId).messages
    const content = extractLastAssistantText(finalMessages)
    const completedEventText =
      projectSubagentEvent({
        event: {
          type: 'completed',
          conversationId: taskId,
          text: content,
        },
        parentToolCallId,
        activityLines,
      }) ?? content
    const completedAt = Date.now()
    const result: SubagentResult = {
      taskId,
      status: abortSignal.aborted ? 'aborted' : 'completed',
      content: completedEventText,
      activityLog: activityLines.join('\n'),
      durationMs: completedAt - startedAt,
      toolUseCount: countToolUses(finalMessages),
      usage: collectTotalAssistantUsage(finalMessages),
      prompt: record.prompt,
      modelName: childModel.model.name ?? childModel.model.model,
      transcript: finalMessages,
    }

    subagentTaskRegistry.update(taskId, {
      status: result.status,
      completedAt,
      result,
    })
  } catch (error) {
    const completedAt = Date.now()
    const status = abortSignal.aborted ? 'aborted' : 'failed'
    const errorMessage = formatErrorMessageWithCauses(error)
    appendActivityLine(
      activityLines,
      parentToolCallId,
      status === 'aborted' ? '[state] aborted' : `[error] ${errorMessage}`,
    )
    liveTaskStreamBus.push({
      type: 'status',
      toolCallId: parentToolCallId,
      status: 'done',
    })
    subagentTaskRegistry.update(taskId, {
      status,
      completedAt,
      error: errorMessage,
      activityLog: activityLines.join('\n'),
      result: {
        taskId,
        status,
        content: errorMessage,
        activityLog: activityLines.join('\n'),
        durationMs: completedAt - startedAt,
        toolUseCount: 0,
        prompt: record.prompt,
        modelName: childModel.model.name ?? childModel.model.model,
        transcript: agentService.getState(taskId).messages,
      },
    })
  } finally {
    unsubscribe()
    // The transcript now lives on the task's result; the conversation, its
    // render streams and its background-activity row go.
    agentService.dropConversation(taskId)
  }

  const updatedRecord = subagentTaskRegistry.get(taskId)
  if (updatedRecord && updatedRecord.status !== 'running') {
    backgroundTaskCompletionBus.pushCompleted({
      kind: 'subagent',
      taskId: updatedRecord.taskId,
      conversationId: updatedRecord.conversationId,
      record: updatedRecord,
    })
  }
}

export async function runSubagent(
  params: RunSubagentParams,
  { agentService }: { agentService: AgentSessionService },
): Promise<SubagentAcceptedResult> {
  const {
    description,
    prompt,
    conversationId,
    source,
    parent,
    childModel,
    signal,
  } = params

  if (signal?.aborted) {
    throw new Error('Subagent dispatch was aborted before start.')
  }

  const title = description.trim()
  if (!title) {
    throw new Error('description is required.')
  }
  const taskPrompt = prompt.trim()
  if (!taskPrompt) {
    throw new Error('prompt is required.')
  }

  const taskId = `sub_${uuidv4().replace(/-/g, '').slice(0, 12)}`
  const abortController = new AbortController()
  if (signal) {
    signal.addEventListener('abort', () => abortController.abort(), {
      once: true,
    })
  }

  const record: SubagentTaskRecord = {
    taskId,
    conversationId,
    source,
    title,
    status: 'running',
    createdAt: Date.now(),
    prompt: taskPrompt,
    abortController,
  }

  subagentTaskRegistry.register(record)

  void runChildAgent(record, parent, childModel, agentService).catch(() => {
    // Errors are persisted on the record; avoid unhandled rejection.
  })

  return {
    accepted: true,
    taskId,
    title,
    status: 'running',
    note: 'Subagent started asynchronously. The result will arrive as a follow-up background event when the child run completes.',
    modelName: childModel.model.name ?? childModel.model.model,
  }
}

export function abortAllSubagentTasks(): void {
  subagentTaskRegistry.abortAll()
}

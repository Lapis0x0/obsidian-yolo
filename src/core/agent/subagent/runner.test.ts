import type { ChatMessage } from '../../../types/chat'
import {
  type ToolCallResponse,
  ToolCallResponseStatus,
} from '../../../types/tool-call.types'
import type { AgentConversationState, AgentSessionService } from '../service'
import type { AgentRuntimeRunInput } from '../types'

import {
  SUBAGENT_DEFAULT_SYSTEM_PROMPT,
  buildSubagentSystemPrompt,
} from './constants'
import type { SubagentParentContext } from './parent-context'
import { buildSubagentParentContext } from './parent-context'
import {
  hasUnsettledApprovalBatch,
  rejectPendingApprovals,
  runSubagent,
} from './runner'
import { subagentTaskRegistry } from './task-registry'

jest.mock('../compaction', () => ({
  resolveAutoContextCompactionInput: () => undefined,
}))

type RunArgs = Parameters<AgentSessionService['run']>[0]

/**
 * The slice of `AgentSessionService` the runner drives, holding one
 * conversation's state and publishing it to subscribers like the real one.
 * `run` hands each call to the test, which decides how that run ends.
 */
class FakeAgentService {
  state: AgentConversationState = {
    conversationId: '',
    status: 'idle',
    messages: [],
    compaction: [],
    pendingCompactionAnchorMessageId: null,
  }
  readonly runs: RunArgs[] = []
  readonly dropped: string[] = []
  private readonly subscribers = new Set<
    (state: AgentConversationState) => void
  >()
  private finishRun: (() => void) | null = null

  run = jest.fn((args: RunArgs) => {
    this.runs.push(args)
    this.publish({ conversationId: args.conversationId, status: 'running' })
    return new Promise<void>((resolve) => {
      this.finishRun = resolve
    })
  })

  /** Ends the current run with `messages` as the conversation's history. */
  settleRun(messages: ChatMessage[]): void {
    this.publish({ status: 'completed', messages })
    const finish = this.finishRun
    this.finishRun = null
    finish?.()
  }

  publish(patch: Partial<AgentConversationState>): void {
    this.state = { ...this.state, ...patch }
    for (const subscriber of [...this.subscribers]) subscriber(this.state)
  }

  setToolResponse(toolCallId: string, response: ToolCallResponse): void {
    this.publish({
      messages: this.state.messages.map((message) =>
        message.role === 'tool'
          ? {
              ...message,
              toolCalls: message.toolCalls.map((toolCall) =>
                toolCall.request.id === toolCallId
                  ? { ...toolCall, response }
                  : toolCall,
              ),
            }
          : message,
      ),
    })
  }

  getState = () => this.state
  isRunning = () => this.state.status === 'running'
  subscribe = (
    _conversationId: string,
    callback: (state: AgentConversationState) => void,
    options?: { emitCurrent?: boolean },
  ) => {
    this.subscribers.add(callback)
    if (options?.emitCurrent ?? true) callback(this.state)
    return () => {
      this.subscribers.delete(callback)
    }
  }
  rejectToolCall = jest.fn(
    ({ toolCallId, reason }: { toolCallId: string; reason?: string }) => {
      this.setToolResponse(toolCallId, {
        status: ToolCallResponseStatus.Rejected,
        reason,
      })
      return true
    },
  )
  dropConversation = (conversationId: string) => {
    this.dropped.push(conversationId)
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const userMessage: ChatMessage = {
  role: 'user',
  id: 'u1',
  content: null,
  promptContent: 'task',
  mentionables: [],
}
const askForTool: ChatMessage = {
  role: 'assistant',
  id: 'a1',
  content: '',
}
const toolMessage = (status: ToolCallResponseStatus): ChatMessage =>
  ({
    role: 'tool',
    id: 't1',
    toolCalls: [
      {
        request: { id: 'call-1', name: 'yolo_local__fs_edit' },
        response: { status },
      },
    ],
  }) as ChatMessage
const finalReply: ChatMessage = {
  role: 'assistant',
  id: 'a2',
  content: 'All done.',
}

const startSubagent = async (service: FakeAgentService) => {
  const accepted = await runSubagent(
    {
      description: 'Child task',
      prompt: 'Do the thing',
      conversationId: 'conv-parent',
      source: {
        type: 'llm_tool_call',
        toolCallId: 'delegate-1',
        assistantMessageId: 'parent-assistant',
      },
      parent: {
        conversationId: 'conv-parent',
        mcpManager: { getSettingsSnapshot: () => ({}) },
      } as unknown as SubagentParentContext,
      childModel: {
        providerClient: {} as never,
        model: { id: 'm', model: 'm', name: 'Model' } as never,
      },
    },
    { agentService: service as unknown as AgentSessionService },
  )
  service.state = { ...service.state, conversationId: accepted.taskId }
  return accepted.taskId
}

describe('subagent driver', () => {
  it('runs the task as a headless conversation of the session service', async () => {
    const service = new FakeAgentService()
    const taskId = await startSubagent(service)

    expect(service.runs).toHaveLength(1)
    expect(service.runs[0]).toMatchObject({
      conversationId: taskId,
      persistState: false,
      activity: { kind: 'subagent', title: 'Child task' },
      input: {
        conversationId: taskId,
        toolApprovalConversationId: 'conv-parent',
      },
    })

    service.settleRun([userMessage, finalReply])
    await settle()

    const record = subagentTaskRegistry.get(taskId)
    expect(record?.status).toBe('completed')
    expect(record?.result?.content).toBe('All done.')
    expect(record?.result?.transcript).toEqual([userMessage, finalReply])
    expect(service.dropped).toEqual([taskId])
  })

  it('carries the turn on itself once the user rejects the paused call', async () => {
    const service = new FakeAgentService()
    const taskId = await startSubagent(service)
    service.settleRun([
      userMessage,
      askForTool,
      toolMessage(ToolCallResponseStatus.PendingApproval),
    ])
    await settle()
    expect(service.runs).toHaveLength(1)

    service.rejectToolCall({ toolCallId: 'call-1' })
    await settle()

    expect(service.runs).toHaveLength(2)
    const continuation = service.runs[1].input
    expect(continuation.requestMessages).toBeUndefined()
    expect(continuation.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCalls: [{ response: { status: ToolCallResponseStatus.Rejected } }],
    })

    service.settleRun([...continuation.messages, finalReply])
    await settle()
    expect(subagentTaskRegistry.get(taskId)?.status).toBe('completed')
  })

  /**
   * Approving the batch's last call makes the service continue the turn on
   * its own; the driver waits for that run rather than starting another.
   */
  it('leaves the turn to the service after an approval', async () => {
    const service = new FakeAgentService()
    const taskId = await startSubagent(service)
    service.settleRun([
      userMessage,
      askForTool,
      toolMessage(ToolCallResponseStatus.PendingApproval),
    ])
    await settle()

    service.setToolResponse('call-1', {
      status: ToolCallResponseStatus.Success,
      data: { type: 'text', text: 'ok' },
    })
    service.publish({ status: 'running' })
    await settle()
    expect(service.runs).toHaveLength(1)

    service.publish({
      status: 'completed',
      messages: [
        userMessage,
        askForTool,
        toolMessage(ToolCallResponseStatus.Success),
        finalReply,
      ],
    })
    await settle()

    expect(service.runs).toHaveLength(1)
    expect(subagentTaskRegistry.get(taskId)?.result?.content).toBe('All done.')
  })

  it('rejects a batch nobody answers once the timeout passes', async () => {
    jest.useFakeTimers()
    try {
      const service = new FakeAgentService()
      await startSubagent(service)
      service.settleRun([
        userMessage,
        askForTool,
        toolMessage(ToolCallResponseStatus.PendingApproval),
      ])
      await Promise.resolve()
      await Promise.resolve()

      jest.advanceTimersByTime(5 * 60 * 1000)

      expect(service.rejectToolCall).toHaveBeenCalledWith(
        expect.objectContaining({
          toolCallId: 'call-1',
          reason: expect.stringContaining('5 minutes'),
        }),
      )
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('rejectPendingApprovals', () => {
  it('rejects only the calls still waiting for the user', () => {
    const service = new FakeAgentService()
    service.state = {
      ...service.state,
      messages: [
        {
          role: 'tool',
          id: 't1',
          toolCalls: [
            {
              request: { id: 'pending-1', name: 'tool' },
              response: { status: ToolCallResponseStatus.PendingApproval },
            },
            {
              request: { id: 'running-1', name: 'tool' },
              response: { status: ToolCallResponseStatus.Running },
            },
          ],
        } as ChatMessage,
      ],
    }

    rejectPendingApprovals(service as unknown as AgentSessionService, 'sub_1')

    expect(service.rejectToolCall).toHaveBeenCalledTimes(1)
    expect(service.rejectToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: 'pending-1' }),
    )
  })
})

describe('hasUnsettledApprovalBatch', () => {
  const messagesWithStatuses = (statuses: ToolCallResponseStatus[]) =>
    [
      {
        role: 'tool' as const,
        id: 'tool-message',
        toolCalls: statuses.map((status, index) => ({
          request: { id: `call-${index}`, name: 'tool' },
          response: { status },
        })),
      },
    ] as Parameters<typeof hasUnsettledApprovalBatch>[0]

  it.each([
    ToolCallResponseStatus.PendingApproval,
    ToolCallResponseStatus.AwaitingUserInput,
    ToolCallResponseStatus.Running,
  ])('keeps the batch paused while a call is %s', (status) => {
    expect(
      hasUnsettledApprovalBatch(
        messagesWithStatuses([ToolCallResponseStatus.Success, status]),
      ),
    ).toBe(true)
  })

  it('allows the batch to resume after every call is terminal', () => {
    expect(
      hasUnsettledApprovalBatch(
        messagesWithStatuses([
          ToolCallResponseStatus.Success,
          ToolCallResponseStatus.Rejected,
          ToolCallResponseStatus.Error,
        ]),
      ),
    ).toBe(false)
  })
})

// A subagent inherits the parent's mode, not just its tool names.
describe('subagent inherits the parent chat mode', () => {
  const capabilityOverrides = new Map([
    ['native_files', { forceEnabled: true }],
    ['terminal', { forceEnabled: true, allowAlwaysAllow: true }],
  ])
  const vaultPathBoundary = {
    vaultBasePath: '/home/me/vault',
    homeDir: '/home/me',
  }

  it('carries the mode grant, the vault boundary and the environment through the parent context', () => {
    const isToolApprovalBypassed = () => true
    const parent = buildSubagentParentContext(
      {
        conversationId: 'conv-1',
        allowedToolNames: ['yolo_local__terminal_command'],
        isToolApprovalBypassed,
        capabilityOverrides,
        vaultPathBoundary,
        runtimeMode: 'max',
        modeEnvironmentPrompt: '<max_environment>…</max_environment>',
      } as unknown as AgentRuntimeRunInput,
      { maxAutoIterations: 100 },
    )

    expect(parent).toMatchObject({
      capabilityOverrides,
      vaultPathBoundary,
      runtimeMode: 'max',
      modeEnvironmentPrompt: '<max_environment>…</max_environment>',
      // The parent's own trust check travels too, so the child follows a
      // YOLO switch flipped after it was delegated.
      isToolApprovalBypassed,
    })
  })

  it('appends the parent mode environment to the subagent system prompt', () => {
    expect(buildSubagentSystemPrompt('<max_environment>cwd</max_environment>'))
      .toBe(`${SUBAGENT_DEFAULT_SYSTEM_PROMPT}

<max_environment>cwd</max_environment>`)
  })

  it('leaves the subagent prompt untouched for a mode with no environment section', () => {
    expect(buildSubagentSystemPrompt()).toBe(SUBAGENT_DEFAULT_SYSTEM_PROMPT)
    expect(buildSubagentSystemPrompt('   ')).toBe(
      SUBAGENT_DEFAULT_SYSTEM_PROMPT,
    )
  })
})

import { useMemo, useRef } from 'react'

import { useLanguage } from '../../../contexts/language-context'
import { usePlugin } from '../../../contexts/plugin-context'
import { useLiveTaskStream } from '../../../hooks/useLiveTaskStream'
import { useSubagentTask } from '../../../hooks/useSubagentTask'
import type { ChatSubagentResultMessage } from '../../../types/chat'
import {
  type ToolCallResponse,
  ToolCallResponseStatus,
} from '../../../types/tool-call.types'
import { useAgentConversationState } from '../useAgentConversationState'
import { useSampledAssistantContent } from '../useAssistantRenderStream'

import {
  SubagentApprovalBlock,
  type SubagentPendingApproval,
} from './SubagentApprovalBlock'
import {
  type SubagentCardArgs,
  buildSubagentCompletionSummary,
  collectSubagentActivityText,
  getLatestActivityLine,
  normalizeActivityLines,
  parseAcceptedSubagentResponse,
  resolveSubagentEffectiveStatus,
} from './subagentCardUtils'
import {
  SubagentCardView,
  type SubagentDisplayStatus,
} from './SubagentCardView'
import { useSubagentDetailRequest } from './subagentDetailRequest'

type SubagentCardProps = {
  toolCallId: string
  response: ToolCallResponse
  args?: SubagentCardArgs
  subagentResult?: ChatSubagentResultMessage
  initialStdout?: string
  initialStderr?: string
  onAbort?: () => void
}

function toDisplayStatus(
  status: ToolCallResponseStatus,
): SubagentDisplayStatus {
  switch (status) {
    case ToolCallResponseStatus.Running:
      return 'running'
    case ToolCallResponseStatus.Success:
      return 'success'
    case ToolCallResponseStatus.Aborted:
      return 'aborted'
    case ToolCallResponseStatus.Error:
      return 'error'
    default:
      return 'dispatched'
  }
}

export function SubagentCard({
  toolCallId,
  response,
  args,
  subagentResult,
  initialStdout,
  initialStderr,
  onAbort,
}: SubagentCardProps) {
  const { t } = useLanguage()
  const detailRequest = useSubagentDetailRequest()
  const stream = useLiveTaskStream(toolCallId)
  const accepted = useMemo(
    () => parseAcceptedSubagentResponse(response),
    [response],
  )

  const effectiveStatus = resolveSubagentEffectiveStatus({
    subagentResult,
    stream,
    response,
  })
  const isRunning = effectiveStatus === ToolCallResponseStatus.Running

  const title =
    args?.title || subagentResult?.title || accepted.title || toolCallId
  const modelName = subagentResult?.modelName || accepted.modelName
  const taskId = subagentResult?.taskId || accepted.taskId
  const liveTask = useSubagentTask(taskId)
  const cardRef = useRef<HTMLDivElement>(null)

  // While it runs, the subagent is a headless conversation of the session
  // service keyed by its task id: its structure comes from that
  // conversation's snapshots, the text it is writing from the render stream.
  // Once it settles the transcript lives on the task's result instead.
  const agentService = usePlugin().getAgentService()
  const liveState = useAgentConversationState(
    agentService,
    taskId && liveTask?.status === 'running' ? taskId : null,
  )
  const liveMessages = liveState?.messages
  const streamingAssistantId = useMemo(() => {
    const last = liveMessages?.at(-1)
    return last?.role === 'assistant' &&
      last.metadata?.generationState === 'streaming'
      ? last.id
      : undefined
  }, [liveMessages])
  const sampledContent = useSampledAssistantContent({
    conversationId: taskId,
    messageId: streamingAssistantId,
    ownerNodeRef: cardRef,
  })

  const fallbackError =
    response.status === ToolCallResponseStatus.Error
      ? response.error
      : undefined

  const activityText = useMemo(
    () =>
      collectSubagentActivityText({
        subagentResult,
        stream,
        initialStderr,
        initialStdout,
        fallbackError,
      }),
    [subagentResult, stream, initialStderr, initialStdout, fallbackError],
  )

  const activityLines = useMemo(
    () => normalizeActivityLines(activityText),
    [activityText],
  )
  const liveAssistantSummary = useMemo(() => {
    const lastLine = (text: string) => text.trim().split('\n').at(-1)
    if (sampledContent?.trim()) return lastLine(sampledContent)
    if (!liveMessages) return undefined
    for (let index = liveMessages.length - 1; index >= 0; index -= 1) {
      const message = liveMessages[index]
      if (message.role === 'assistant' && message.content.trim().length > 0) {
        return lastLine(message.content)
      }
    }
    return undefined
  }, [sampledContent, liveMessages])

  const activitySubtitle = subagentResult
    ? buildSubagentCompletionSummary({ subagentResult, t })
    : liveAssistantSummary ||
      getLatestActivityLine(activityLines) ||
      (isRunning
        ? t('chat.subagent.planningNextMoves', 'Planning next moves')
        : t('chat.subagent.noActivity', 'No activity yet.'))

  const prompt = subagentResult?.prompt ?? liveTask?.prompt

  // Surface pending tool approvals inside the card. A subagent's run stops at
  // PendingApproval like any conversation's; deciding here goes through the
  // service's ordinary approval flow for the subagent's conversation.
  const pendingApprovals = useMemo<SubagentPendingApproval[]>(() => {
    const result: SubagentPendingApproval[] = []
    for (const message of liveMessages ?? []) {
      if (message.role !== 'tool') continue
      for (const toolCall of message.toolCalls) {
        if (
          toolCall.response.status === ToolCallResponseStatus.PendingApproval
        ) {
          result.push({
            toolCallId: toolCall.request.id,
            request: toolCall.request,
          })
        }
      }
    }
    return result
  }, [liveMessages])
  const isAwaitingApproval = pendingApprovals.length > 0
  const subtitle = isAwaitingApproval
    ? pendingApprovals.length > 1
      ? t(
          'chat.subagent.approval.headingMulti',
          'Awaiting approval · {count}',
        ).replace('{count}', String(pendingApprovals.length))
      : t('chat.subagent.approval.heading', 'Awaiting approval')
    : activitySubtitle

  return (
    <SubagentCardView
      title={title}
      modelName={modelName}
      subtitle={subtitle}
      status={toDisplayStatus(effectiveStatus)}
      prompt={prompt}
      taskId={taskId}
      cardRef={cardRef}
      transcript={
        subagentResult?.transcript ??
        liveTask?.result?.transcript ??
        liveMessages
      }
      activityLines={activityLines}
      detailStats={
        subagentResult
          ? {
              durationMs: subagentResult.durationMs,
              toolUseCount: subagentResult.toolUseCount,
              totalTokens: subagentResult.usage?.total_tokens,
            }
          : undefined
      }
      onAbort={isRunning ? onAbort : undefined}
      detailRequested={detailRequest?.request.source.toolCallId === toolCallId}
      onDetailRequestHandled={detailRequest?.handled}
      footer={
        isAwaitingApproval && taskId ? (
          <SubagentApprovalBlock
            conversationId={taskId}
            pendingApprovals={pendingApprovals}
          />
        ) : undefined
      }
    />
  )
}

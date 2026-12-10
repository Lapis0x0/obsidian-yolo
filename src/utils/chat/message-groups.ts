import {
  AssistantToolMessageGroup,
  ChatMessage,
  ChatUserMessage,
} from '../../types/chat'

export function groupAssistantAndToolMessages(
  messages: readonly ChatMessage[],
  assistantGroupBoundaryMessageIds: readonly string[] = [],
): (ChatUserMessage | AssistantToolMessageGroup)[] {
  const breakBeforeMessageIdSet = new Set(assistantGroupBoundaryMessageIds)
  return messages.reduce(
    (
      acc: (ChatUserMessage | AssistantToolMessageGroup)[],
      message,
    ): (ChatUserMessage | AssistantToolMessageGroup)[] => {
      if (message.role === 'user') {
        // Always push user messages directly
        acc.push(message)
      } else if (
        message.role === 'external_agent_result' ||
        message.role === 'subagent_result' ||
        message.role === 'terminal_command_result'
      ) {
        acc.push([message])
      } else {
        // For assistant or tool messages, check if we can add to an existing group
        const lastItem = acc[acc.length - 1]

        // If last item is an array (a group), and current message is an assistant or tool message, add to group
        if (
          Array.isArray(lastItem) &&
          (message.role === 'assistant' || message.role === 'tool') &&
          !breakBeforeMessageIdSet.has(message.id)
        ) {
          lastItem.push(message)
        } else {
          // Otherwise, create a new group
          acc.push([message])
        }
      }
      return acc
    },
    [],
  )
}

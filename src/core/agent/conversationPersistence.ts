import { App } from 'obsidian'

import { DEFAULT_UNTITLED_CONVERSATION_TITLE } from '../../constants'
import { ChatManager } from '../../database/json/chat/ChatManager'
import { compactConversationMessagesForStorage } from '../../database/json/chat/promptSnapshotStore'
import type { ChatConversation } from '../../database/json/chat/types'
import type { YoloSettings } from '../../settings/schema/setting.types'
import type {
  ChatConversationCompactionState,
  ChatMessage,
  SerializedChatMessage,
} from '../../types/chat'
import { normalizeChatConversationCompactionState } from '../../types/chat'
import { ToolCallResponseStatus } from '../../types/tool-call.types'
import { serializeMentionable } from '../../utils/chat/mentionable'

const CHAT_HISTORY_UPDATED_EVENT = 'yolo:chat-history-updated'

const serializeChatMessage = (message: ChatMessage): SerializedChatMessage => {
  switch (message.role) {
    case 'user':
      return {
        role: 'user',
        content: message.content,
        promptContent: message.promptContent,
        snapshotRef: message.snapshotRef,
        id: message.id,
        mentionables: message.mentionables.map(serializeMentionable),
        selectedSkills: message.selectedSkills ?? [],
        selectedModelIds: message.selectedModelIds ?? [],
        reasoningLevel: message.reasoningLevel,
        timeContext: message.timeContext,
        injectedContext: message.injectedContext,
        deliveredMidTurn: message.deliveredMidTurn,
      }
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content,
        reasoning: message.reasoning,
        annotations: message.annotations,
        toolCallRequests: message.toolCallRequests,
        id: message.id,
        metadata: message.metadata,
      }
    case 'tool':
      return {
        role: 'tool',
        toolCalls: message.toolCalls.map((tc) => ({
          ...tc,
          response:
            tc.response.status === ToolCallResponseStatus.Success
              ? {
                  ...tc.response,
                  data: {
                    ...tc.response.data,
                    // Replace inline base64 data URLs with cache:// refs
                    // to avoid bloating the conversation JSON file.
                    contentParts: tc.response.data.contentParts?.map((part) =>
                      part.type === 'image_url' && part.image_url.cacheKey
                        ? {
                            type: 'image_url' as const,
                            image_url: {
                              url: `cache://${part.image_url.cacheKey}`,
                              cacheKey: part.image_url.cacheKey,
                            },
                          }
                        : part,
                    ),
                  },
                }
              : tc.response,
        })),
        id: message.id,
        metadata: message.metadata,
      }
    case 'external_agent_result':
    case 'subagent_result':
    case 'terminal_command_result':
      return message
  }
}

export const createAgentConversationPersistence = (
  app: App,
  getSettings: () => YoloSettings,
  options: {
    /**
     * Fields a conversation's file starts with besides its messages — its
     * preferences, which live in memory until the file exists.
     */
    getNewConversationFields?: (
      conversationId: string,
    ) => Partial<ChatConversation> | undefined
  } = {},
) => {
  return {
    persistConversationMessages: async ({
      conversationId,
      messages,
      compaction,
      touchUpdatedAt,
    }: {
      conversationId: string
      messages: ChatMessage[]
      compaction?: ChatConversationCompactionState
      touchUpdatedAt?: boolean
    }): Promise<void> => {
      const settings = getSettings()
      const chatManager = new ChatManager(app, settings)
      const serializedMessages = messages.map(serializeChatMessage)
      await chatManager.mutateChat(conversationId, async (current) => {
        const compactedMessages = await compactConversationMessagesForStorage({
          app,
          conversationId,
          messages: serializedMessages,
          previousMessages: current?.messages,
          settings,
        })
        if (current) {
          return ChatManager.applyUpdates(
            current,
            {
              messages: compactedMessages,
              compaction:
                compaction ??
                normalizeChatConversationCompactionState(current.compaction),
            },
            touchUpdatedAt === undefined ? undefined : { touchUpdatedAt },
          )
        }
        return ChatManager.newChat({
          ...options.getNewConversationFields?.(conversationId),
          id: conversationId,
          title: DEFAULT_UNTITLED_CONVERSATION_TITLE,
          messages: compactedMessages,
          compaction: compaction ?? [],
        })
      })

      window.dispatchEvent(new CustomEvent(CHAT_HISTORY_UPDATED_EVENT))
    },
  }
}

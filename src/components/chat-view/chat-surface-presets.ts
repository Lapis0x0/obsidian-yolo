export type AssistantActionSurfacePreset = {
  showInlineInfo: boolean
  showRetryAction: boolean
  showInsertAction: boolean
  showCopyAction: boolean
  showBranchAction: boolean
  showEditAction: boolean
  showDeleteAction: boolean
  showQuoteAction: boolean
}

export type UserMessageSurfacePreset = {
  showReasoningSelect: boolean
  showModelControl: boolean
  showPlaceholder: boolean
  allowAgentModeOption: boolean
}

export type ChatSurfacePreset = {
  id: 'chat' | 'cli' | 'quick-ask'
  assistantActions: AssistantActionSurfacePreset
  userMessage: UserMessageSurfacePreset
}

export const CHAT_SURFACE_PRESETS: Record<
  ChatSurfacePreset['id'],
  ChatSurfacePreset
> = {
  chat: {
    id: 'chat',
    assistantActions: {
      showInlineInfo: true,
      showRetryAction: true,
      showInsertAction: true,
      showCopyAction: true,
      showBranchAction: true,
      showEditAction: true,
      showDeleteAction: true,
      showQuoteAction: true,
    },
    userMessage: {
      showReasoningSelect: true,
      showModelControl: true,
      showPlaceholder: true,
      allowAgentModeOption: true,
    },
  },
  cli: {
    id: 'cli',
    assistantActions: {
      showInlineInfo: true,
      showRetryAction: true,
      showInsertAction: true,
      showCopyAction: true,
      showBranchAction: false,
      showEditAction: false,
      showDeleteAction: false,
      showQuoteAction: true,
    },
    userMessage: {
      showReasoningSelect: false,
      showModelControl: false,
      showPlaceholder: false,
      allowAgentModeOption: false,
    },
  },
  'quick-ask': {
    id: 'quick-ask',
    assistantActions: {
      showInlineInfo: false,
      showRetryAction: false,
      showInsertAction: false,
      showCopyAction: true,
      showBranchAction: false,
      showEditAction: false,
      showDeleteAction: true,
      showQuoteAction: false,
    },
    userMessage: {
      showReasoningSelect: false,
      showModelControl: false,
      showPlaceholder: false,
      allowAgentModeOption: false,
    },
  },
}

export function getChatSurfacePreset(id: ChatSurfacePreset['id']) {
  return CHAT_SURFACE_PRESETS[id]
}

/**
 * A surface's preset with the user's chat preferences applied: the reply
 * stats line shows only where the surface offers it and the user turned it on.
 */
export function withChatPreferences(
  preset: ChatSurfacePreset,
  preferences: { showResponseInfo: boolean },
): ChatSurfacePreset {
  return {
    ...preset,
    assistantActions: {
      ...preset.assistantActions,
      showInlineInfo:
        preset.assistantActions.showInlineInfo && preferences.showResponseInfo,
    },
  }
}

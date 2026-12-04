import type { ChatConversation } from '../../database/json/chat/types'
import type { YoloSettings } from '../../settings/schema/setting.types'
import type { ConversationOverrideSettings } from '../../types/conversation-settings.types'
import {
  type ReasoningLevel,
  getDefaultReasoningLevel,
  normalizeStoredReasoningLevel,
} from '../../types/reasoning'
import {
  type ChatMode,
  type ToolChatMode,
  isToolChatMode,
  normalizePersistedChatMode,
  normalizeYoloEnabled,
} from '../agent/chat-mode'
import { DEFAULT_ASSISTANT_ID } from '../agent/default-assistant'

type CliModeByRuntime = NonNullable<
  ConversationOverrideSettings['cliChatModeByRuntime']
>
type CliYoloByRuntime = NonNullable<
  ConversationOverrideSettings['cliAgentYoloEnabledByRuntime']
>

/**
 * What a conversation itself has chosen. Only independent facts live here:
 * the mode that actually runs (a Max conversation opened on mobile runs as
 * Agent), the YOLO flag of that mode, and the assistant to fall back to when
 * this one was deleted are all derived from these when read, never stored.
 */
export type ConversationPreferences = {
  readonly assistantId: string
  readonly modelId: string
  readonly reasoningLevel: ReasoningLevel
  /** The mode the user picked — never a runtime downgrade of it. */
  readonly chatMode: ChatMode
  /** Each tool mode owns a trust profile; Ask reads Agent's. */
  readonly yolo: Readonly<Record<ToolChatMode, boolean>>
  /** Per CLI runtime; an absent runtime follows the global default. */
  readonly cliModeByRuntime: Readonly<CliModeByRuntime>
  readonly cliYoloByRuntime: Readonly<CliYoloByRuntime>
}

/** The reasoning level a model gets when picked: remembered, else its default. */
export const reasoningLevelForModel = (
  settings: YoloSettings,
  modelId: string | null | undefined,
): ReasoningLevel => {
  if (!modelId) return 'off'
  const model = settings.chatModels.find((m) => m.id === modelId) ?? null
  return (
    normalizeStoredReasoningLevel(
      settings.chatOptions.reasoningLevelByModelId?.[modelId],
    ) ?? getDefaultReasoningLevel(model)
  )
}

/**
 * The model an assistant brings: its own when that model still exists, else
 * the global chat model.
 */
export const modelForAssistant = (
  settings: YoloSettings,
  assistantId: string,
): string => {
  const assistantModelId = settings.assistants.find(
    (assistant) => assistant.id === assistantId,
  )?.modelId
  return assistantModelId &&
    settings.chatModels.some((model) => model.id === assistantModelId)
    ? assistantModelId
    : settings.chatModelId
}

/** A new conversation's preferences: the global defaults, as they are now. */
export const defaultConversationPreferences = (
  settings: YoloSettings,
): ConversationPreferences => {
  const assistantId = settings.currentAssistantId ?? DEFAULT_ASSISTANT_ID
  const modelId = modelForAssistant(settings, assistantId)
  return {
    assistantId,
    modelId,
    reasoningLevel: reasoningLevelForModel(settings, modelId),
    chatMode: normalizePersistedChatMode(
      settings.chatOptions.chatMode,
      'agent',
    ),
    yolo: {
      agent: settings.chatOptions.agentYoloEnabled ?? false,
      max: settings.chatOptions.maxYoloEnabled ?? false,
    },
    cliModeByRuntime: {},
    cliYoloByRuntime: {},
  }
}

/**
 * A stored conversation's preferences. A field the file does not carry — a
 * conversation older than the field, or one written by a path that never set
 * it — reads as the global default.
 */
export const readConversationPreferences = (
  conversation: Pick<
    ChatConversation,
    'assistantId' | 'conversationModelId' | 'reasoningLevel' | 'overrides'
  >,
  settings: YoloSettings,
): ConversationPreferences => {
  const defaults = defaultConversationPreferences(settings)
  const overrides = conversation.overrides ?? null
  const rawMode = overrides?.chatMode ?? null
  const assistantId = conversation.assistantId ?? defaults.assistantId
  const modelId =
    conversation.conversationModelId ?? modelForAssistant(settings, assistantId)
  return {
    assistantId,
    modelId,
    reasoningLevel:
      normalizeStoredReasoningLevel(conversation.reasoningLevel) ??
      reasoningLevelForModel(settings, modelId),
    chatMode: normalizePersistedChatMode(rawMode, defaults.chatMode),
    yolo: {
      // `agent-full` was "Agent with auto-approval" before trust became a
      // switch of its own.
      agent: normalizeYoloEnabled(
        rawMode,
        overrides?.agentYoloEnabled,
        defaults.yolo.agent,
      ),
      max: normalizeYoloEnabled(
        null,
        overrides?.maxYoloEnabled,
        defaults.yolo.max,
      ),
    },
    cliModeByRuntime: overrides?.cliChatModeByRuntime ?? {},
    cliYoloByRuntime: overrides?.cliAgentYoloEnabledByRuntime ?? {},
  }
}

/** The conversation-file fields that store `preferences`. */
export const conversationPreferencesFileFields = (
  preferences: ConversationPreferences,
): Pick<
  ChatConversation,
  'assistantId' | 'conversationModelId' | 'reasoningLevel' | 'overrides'
> => ({
  assistantId: preferences.assistantId,
  conversationModelId: preferences.modelId,
  reasoningLevel: preferences.reasoningLevel,
  overrides: {
    chatMode: preferences.chatMode,
    agentYoloEnabled: preferences.yolo.agent,
    maxYoloEnabled: preferences.yolo.max,
    ...(Object.keys(preferences.cliModeByRuntime).length > 0
      ? { cliChatModeByRuntime: { ...preferences.cliModeByRuntime } }
      : {}),
    ...(Object.keys(preferences.cliYoloByRuntime).length > 0
      ? { cliAgentYoloEnabledByRuntime: { ...preferences.cliYoloByRuntime } }
      : {}),
  },
})

/** The trust profile `mode` reads: Max's for Max, Agent's otherwise. */
export const trustProfileForMode = (mode: ChatMode): ToolChatMode =>
  mode === 'max' ? 'max' : 'agent'

/**
 * Whether a run in `mode` executes tool calls without asking. Only the two
 * tool modes have a trust profile to bypass with; Ask has no tools that need
 * approval and a module mode brings its own approval policy.
 */
export const bypassesToolApproval = (
  preferences: ConversationPreferences,
  mode: ChatMode,
): boolean => isToolChatMode(mode) && preferences.yolo[mode]

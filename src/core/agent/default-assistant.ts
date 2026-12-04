import { YoloSettings } from '../../settings/schema/setting.types'
import { Assistant } from '../../types/assistant.types'

import {
  buildAssistantToolPreferencesFromEnabledToolNames,
  buildDefaultBuiltinCapabilityPreferences,
  getAssistantToolPreferences,
} from './tool-preferences'

export const DEFAULT_ASSISTANT_ID = '__default_agent__'

const DEFAULT_ASSISTANT_NAME = 'Default'
const DEFAULT_ASSISTANT_DESCRIPTION = 'Default editing agent for sidebar chat.'
const DEFAULT_ASSISTANT_SYSTEM_PROMPT = ''

export const isDefaultAssistantId = (assistantId?: string | null): boolean =>
  assistantId === DEFAULT_ASSISTANT_ID

/**
 * The assistant `assistantId` names, or the default assistant when it names
 * none or one that no longer exists. Every surface that runs a conversation
 * resolves its assistant through this, so "no assistant" never reaches prompt
 * assembly. Settings always hold a default assistant
 * (`ensureDefaultAssistantInSettings` runs on every load and save), so a
 * missing one is a broken invariant, not a state to paper over.
 */
export const resolveAssistantOrDefault = (
  assistants: readonly Assistant[],
  assistantId: string | null | undefined,
): Assistant => {
  const named = assistantId
    ? assistants.find((assistant) => assistant.id === assistantId)
    : undefined
  if (named) return named
  const defaultAssistant = assistants.find((assistant) =>
    isDefaultAssistantId(assistant.id),
  )
  if (!defaultAssistant) {
    throw new Error('[YOLO] Settings hold no default assistant.')
  }
  return defaultAssistant
}

export const createDefaultAssistant = (): Assistant => ({
  id: DEFAULT_ASSISTANT_ID,
  name: DEFAULT_ASSISTANT_NAME,
  description: DEFAULT_ASSISTANT_DESCRIPTION,
  systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
  // Omit modelId so new Default agents follow the global chat model.
  persona: 'balanced',
  enabledToolNames: [],
  toolPreferences: {},
  builtinCapabilityPreferences: buildDefaultBuiltinCapabilityPreferences(),
  toolServerPreferences: {},
  skillPreferences: {},
  includeCurrentFileContent: true,
  timeContextEnabled: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
})

const hasDefaultAssistantChanged = (
  current: Assistant,
  normalized: Assistant,
): boolean => {
  return (
    current.id !== normalized.id ||
    current.name !== normalized.name ||
    current.description !== normalized.description ||
    current.systemPrompt !== normalized.systemPrompt ||
    current.modelId !== normalized.modelId ||
    current.persona !== normalized.persona ||
    JSON.stringify(current.enabledToolNames ?? []) !==
      JSON.stringify(normalized.enabledToolNames ?? []) ||
    JSON.stringify(current.toolPreferences ?? {}) !==
      JSON.stringify(normalized.toolPreferences ?? {}) ||
    JSON.stringify(current.builtinCapabilityPreferences ?? {}) !==
      JSON.stringify(normalized.builtinCapabilityPreferences ?? {}) ||
    JSON.stringify(current.toolServerPreferences ?? {}) !==
      JSON.stringify(normalized.toolServerPreferences ?? {}) ||
    JSON.stringify(current.skillPreferences ?? {}) !==
      JSON.stringify(normalized.skillPreferences ?? {}) ||
    (current.includeCurrentFileContent ?? true) !==
      normalized.includeCurrentFileContent ||
    (current.timeContextEnabled ?? true) !== normalized.timeContextEnabled
  )
}

const normalizeDefaultAssistant = (assistant: Assistant): Assistant => {
  const createdAt = assistant.createdAt ?? Date.now()
  const toolPreferences = getAssistantToolPreferences(assistant)
  const normalizedBase: Assistant = {
    ...assistant,
    id: DEFAULT_ASSISTANT_ID,
    name: assistant.name?.trim() || DEFAULT_ASSISTANT_NAME,
    description: assistant.description?.trim() || DEFAULT_ASSISTANT_DESCRIPTION,
    systemPrompt:
      typeof assistant.systemPrompt === 'string'
        ? assistant.systemPrompt
        : DEFAULT_ASSISTANT_SYSTEM_PROMPT,
    // Keep empty/undefined modelId as "follow global default"; never rewrite it.
    modelId: assistant.modelId || undefined,
    enabledToolNames: assistant.enabledToolNames ?? [],
    toolPreferences:
      Object.keys(toolPreferences).length > 0
        ? toolPreferences
        : buildAssistantToolPreferencesFromEnabledToolNames(
            assistant.enabledToolNames,
          ),
    builtinCapabilityPreferences: assistant.builtinCapabilityPreferences ?? {},
    toolServerPreferences: assistant.toolServerPreferences ?? {},
    skillPreferences: assistant.skillPreferences ?? {},
    includeCurrentFileContent: assistant.includeCurrentFileContent ?? true,
    timeContextEnabled: assistant.timeContextEnabled ?? true,
    createdAt,
    updatedAt: assistant.updatedAt ?? createdAt,
  }

  if (!hasDefaultAssistantChanged(assistant, normalizedBase)) {
    return normalizedBase
  }

  return {
    ...normalizedBase,
    updatedAt: Date.now(),
  }
}

export const ensureDefaultAssistantInSettings = (
  settings: YoloSettings,
): YoloSettings => {
  const assistants = settings.assistants || []
  const existingDefault = assistants.find((assistant) =>
    isDefaultAssistantId(assistant.id),
  )
  const normalizedDefault = existingDefault
    ? normalizeDefaultAssistant(existingDefault)
    : createDefaultAssistant()

  // The default agent keeps the position the user sorted it to; a missing
  // one is added at the front.
  const nextAssistants: Assistant[] = existingDefault
    ? assistants.flatMap((assistant) => {
        if (!isDefaultAssistantId(assistant.id)) return [assistant]
        return assistant === existingDefault ? [normalizedDefault] : []
      })
    : [normalizedDefault, ...assistants]

  return {
    ...settings,
    assistants: nextAssistants,
    currentAssistantId:
      settings.currentAssistantId &&
      nextAssistants.some(
        (assistant) => assistant.id === settings.currentAssistantId,
      )
        ? settings.currentAssistantId
        : DEFAULT_ASSISTANT_ID,
  }
}

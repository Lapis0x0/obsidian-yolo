import { parseYoloSettings } from '../../settings/schema/settings'

import {
  DEFAULT_ASSISTANT_ID,
  createDefaultAssistant,
  ensureDefaultAssistantInSettings,
  resolveAssistantOrDefault,
} from './default-assistant'

const createBaseSettings = () =>
  parseYoloSettings({
    chatModelId: 'model-a',
    continuationOptions: {
      enableTabCompletion: false,
      tabCompletionSystemPrompt: '',
      tabCompletionLengthPreset: 'medium',
      quickAskContextBeforeChars: 5000,
      quickAskContextAfterChars: 2000,
      tabCompletionOptions: {
        idleTriggerEnabled: false,
        autoTriggerDelayMs: 3000,
        autoTriggerCooldownMs: 15000,
        triggerDelayMs: 3000,
        minContextLength: 20,
        contextRange: 4000,
        maxSuggestionLength: 2000,
        temperature: 0.5,
        requestTimeoutMs: 12000,
      },
      tabCompletionTriggers: [],
    },
  })

describe('ensureDefaultAssistantInSettings', () => {
  it('preserves timestamps for an already normalized default assistant', () => {
    const settings = {
      ...createBaseSettings(),
      assistants: [
        {
          id: DEFAULT_ASSISTANT_ID,
          name: 'Default',
          description: 'Default editing agent for sidebar chat.',
          systemPrompt: '',
          modelId: 'model-a',
          persona: 'balanced' as const,
          enabledToolNames: [],
          skillPreferences: {},
          createdAt: 111,
          updatedAt: 222,
        },
      ],
      currentAssistantId: DEFAULT_ASSISTANT_ID,
    }

    const result = ensureDefaultAssistantInSettings(settings)

    expect(result.assistants[0]?.createdAt).toBe(111)
    expect(result.assistants[0]?.updatedAt).toBe(222)
  })

  it('refreshes updatedAt when default assistant normalization changes fields', () => {
    const originalNow = Date.now
    Date.now = jest.fn(() => 999)

    try {
      const settings = {
        ...createBaseSettings(),
        chatModelId: 'model-b',
        assistants: [
          {
            id: DEFAULT_ASSISTANT_ID,
            name: '',
            description: '',
            systemPrompt: '',
            createdAt: 111,
            updatedAt: 222,
          },
        ],
        currentAssistantId: DEFAULT_ASSISTANT_ID,
      }

      const result = ensureDefaultAssistantInSettings(settings)

      expect(result.assistants[0]?.name).toBe('Default')
      expect(result.assistants[0]?.updatedAt).toBe(999)
      expect(result.assistants[0]?.createdAt).toBe(111)
    } finally {
      Date.now = originalNow
    }
  })

  it('creates a follow-default Default agent when none exists', () => {
    const settings = {
      ...createBaseSettings(),
      assistants: [],
      currentAssistantId: undefined,
    }

    const result = ensureDefaultAssistantInSettings(settings)

    expect(result.assistants[0]?.id).toBe(DEFAULT_ASSISTANT_ID)
    expect(result.assistants[0]?.modelId).toBeUndefined()
  })

  it('keeps the default agent where the user sorted it', () => {
    const base = ensureDefaultAssistantInSettings({
      ...createBaseSettings(),
      assistants: [],
    })
    const defaultAssistant = base.assistants[0]
    const custom = { ...defaultAssistant, id: 'custom-a', name: 'A' }
    const settings = {
      ...base,
      assistants: [custom, defaultAssistant],
    }

    const result = ensureDefaultAssistantInSettings(settings)

    expect(result.assistants.map((assistant) => assistant.id)).toEqual([
      'custom-a',
      DEFAULT_ASSISTANT_ID,
    ])
  })

  it('preserves follow-default modelId and does not rewrite existing concrete modelId', () => {
    const followSettings = {
      ...createBaseSettings(),
      assistants: [
        {
          id: DEFAULT_ASSISTANT_ID,
          name: 'Default',
          description: 'Default editing agent for sidebar chat.',
          systemPrompt: '',
          enabledToolNames: [],
          skillPreferences: {},
          createdAt: 111,
          updatedAt: 222,
        },
      ],
      currentAssistantId: DEFAULT_ASSISTANT_ID,
    }

    const followResult = ensureDefaultAssistantInSettings(followSettings)
    expect(followResult.assistants[0]?.modelId).toBeUndefined()
    expect(followResult.assistants[0]?.updatedAt).toBe(222)

    const fixedSettings = {
      ...createBaseSettings(),
      assistants: [
        {
          id: DEFAULT_ASSISTANT_ID,
          name: 'Default',
          description: 'Default editing agent for sidebar chat.',
          systemPrompt: '',
          modelId: 'model-a',
          persona: 'balanced' as const,
          enabledToolNames: [],
          skillPreferences: {},
          createdAt: 111,
          updatedAt: 222,
        },
      ],
      currentAssistantId: DEFAULT_ASSISTANT_ID,
    }

    const fixedResult = ensureDefaultAssistantInSettings(fixedSettings)
    expect(fixedResult.assistants[0]?.modelId).toBe('model-a')
  })
})

describe('resolveAssistantOrDefault', () => {
  const defaultAssistant = createDefaultAssistant()
  const writer = { ...createDefaultAssistant(), id: 'writer', name: 'Writer' }
  const assistants = [defaultAssistant, writer]

  it('returns the assistant the id names', () => {
    expect(resolveAssistantOrDefault(assistants, 'writer')).toBe(writer)
  })

  it('falls back to the default assistant for a missing or unknown id', () => {
    expect(resolveAssistantOrDefault(assistants, undefined)).toBe(
      defaultAssistant,
    )
    expect(resolveAssistantOrDefault(assistants, 'deleted')).toBe(
      defaultAssistant,
    )
  })

  it('throws when settings break the always-a-default invariant', () => {
    expect(() => resolveAssistantOrDefault([writer], 'deleted')).toThrow(
      'no default assistant',
    )
  })
})

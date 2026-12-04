import { ChatManager } from '../../database/json/chat/ChatManager'
import type { ChatConversation } from '../../database/json/chat/types'
import { CHAT_SCHEMA_VERSION } from '../../database/json/chat/types'
import type { YoloSettings } from '../../settings/schema/setting.types'

import { ConversationPreferencesStore } from './conversationPreferencesStore'

const makeSettings = (overrides: Partial<YoloSettings> = {}): YoloSettings =>
  ({
    chatModelId: 'model-default',
    currentAssistantId: 'assistant-a',
    assistants: [
      { id: 'assistant-a', name: 'A', modelId: 'model-a' },
      { id: 'assistant-b', name: 'B', modelId: 'model-b' },
      { id: 'assistant-c', name: 'C' },
    ],
    chatModels: [{ id: 'model-default' }, { id: 'model-a' }, { id: 'model-b' }],
    chatOptions: {
      chatMode: 'agent',
      agentYoloEnabled: false,
      maxYoloEnabled: true,
      reasoningLevelByModelId: { 'model-a': 'high' },
    },
    ...overrides,
  }) as unknown as YoloSettings

const makeConversation = (
  id: string,
  fields: Partial<ChatConversation> = {},
): ChatConversation => ({
  id,
  title: 'Chat',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
  schemaVersion: CHAT_SCHEMA_VERSION,
  ...fields,
})

function setup(
  options: {
    settings?: YoloSettings
    files?: Record<string, ChatConversation>
  } = {},
) {
  let settings = options.settings ?? makeSettings()
  const files = new Map(Object.entries(options.files ?? {}))
  const chatManager = {
    findById: jest.fn(async (id: string) => files.get(id) ?? null),
    mutateChat: jest.fn(
      async (
        id: string,
        mutate: (current: ChatConversation | null) => ChatConversation | null,
      ) => {
        const next = mutate(files.get(id) ?? null)
        if (next) files.set(id, next)
        return next ?? files.get(id) ?? null
      },
    ),
  }
  const setSettings = jest.fn(async (next: YoloSettings) => {
    settings = next
    return true
  })
  const store = new ConversationPreferencesStore({
    getSettings: () => settings,
    setSettings,
    getChatManager: () => chatManager as unknown as ChatManager,
  })
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    store,
    files,
    chatManager,
    setSettings,
    getSettings: () => settings,
    flush,
  }
}

describe('ConversationPreferencesStore', () => {
  it('starts a new conversation on the global defaults', () => {
    const { store } = setup()

    expect(store.create('new')).toEqual({
      assistantId: 'assistant-a',
      modelId: 'model-a',
      reasoningLevel: 'high',
      chatMode: 'agent',
      yolo: { agent: false, max: true },
      cliModeByRuntime: {},
      cliYoloByRuntime: {},
    })
  })

  it("reads a stored conversation's own choices, and the defaults for fields it lacks", async () => {
    const { store } = setup({
      files: {
        stored: makeConversation('stored', {
          assistantId: 'assistant-b',
          overrides: { chatMode: 'max', maxYoloEnabled: false },
        }),
      },
    })

    await expect(store.open('stored')).resolves.toMatchObject({
      assistantId: 'assistant-b',
      // No stored model: the assistant's.
      modelId: 'model-b',
      chatMode: 'max',
      yolo: { agent: false, max: false },
    })
  })

  it('reads the legacy agent-full mode as Agent with its trust profile on', async () => {
    const { store } = setup({
      files: {
        legacy: makeConversation('legacy', {
          overrides: { chatMode: 'agent-full' as never },
        }),
      },
    })

    await expect(store.open('legacy')).resolves.toMatchObject({
      chatMode: 'agent',
      yolo: { agent: true },
    })
  })

  it('keeps preferences set while the file was still being read', async () => {
    const { store } = setup({
      files: { stored: makeConversation('stored') },
    })

    const opening = store.open('stored')
    store.create('stored')
    store.setYolo('stored', 'agent', true)

    await expect(opening).resolves.toMatchObject({ yolo: { agent: true } })
  })

  it('keeps a conversation deleted while its file was being read forgotten', async () => {
    const { store } = setup({
      files: { stored: makeConversation('stored') },
    })

    const opening = store.open('stored')
    store.drop('stored')
    await opening

    expect(store.get('stored')).toBeUndefined()
  })

  it('writes only the preference fields of a stored conversation, at once', async () => {
    const { store, files, flush } = setup({
      files: {
        stored: makeConversation('stored', {
          title: 'Kept',
          projectId: 'project-1',
          // A field written by versions before the sampling overrides were removed.
          overrides: { temperature: 0.2, chatMode: 'agent' } as never,
        }),
      },
    })
    await store.open('stored')

    store.setYolo('stored', 'agent', true)
    await flush()

    expect(files.get('stored')).toMatchObject({
      title: 'Kept',
      projectId: 'project-1',
      updatedAt: 1,
      assistantId: 'assistant-a',
      overrides: { chatMode: 'agent', agentYoloEnabled: true },
    })
    // The removed sampling overrides go with the first rewrite.
    expect(files.get('stored')?.overrides).not.toHaveProperty('temperature')
  })

  it('keeps an unsaved conversation in memory and hands its fields to the creator', async () => {
    const { store, files, chatManager, flush } = setup()
    store.create('new')

    store.setYolo('new', 'agent', true)
    await flush()

    expect(files.has('new')).toBe(false)
    expect(chatManager.mutateChat).toHaveBeenCalled()
    expect(store.fileFields('new')).toMatchObject({
      overrides: { agentYoloEnabled: true },
    })
  })

  it('notifies the subscribers of that conversation only', () => {
    const { store } = setup()
    store.create('one')
    store.create('two')
    const one = jest.fn()
    const two = jest.fn()
    store.subscribe('one', one)
    store.subscribe('two', two)

    store.setModel('one', 'model-b')

    expect(one).toHaveBeenCalledTimes(1)
    expect(two).not.toHaveBeenCalled()
    expect(store.get('one')?.modelId).toBe('model-b')
  })

  it('makes a choice the default for new conversations', async () => {
    const { store, getSettings, flush } = setup()
    store.create('c')

    store.selectAssistant('c', 'assistant-b')
    store.setYolo('c', 'agent', true, { acknowledgeFullAccess: true })
    store.setChatMode('c', 'ask')
    store.setReasoningLevel('c', 'low')
    await flush()

    expect(getSettings()).toMatchObject({
      currentAssistantId: 'assistant-b',
      chatOptions: {
        chatMode: 'ask',
        agentYoloEnabled: true,
        fullAccessWarningConfirmed: true,
        reasoningLevelByModelId: { 'model-a': 'high', 'model-b': 'low' },
      },
    })
    expect(store.get('c')).toMatchObject({
      assistantId: 'assistant-b',
      modelId: 'model-b',
      reasoningLevel: 'low',
    })
  })

  it('never makes a module chat mode the default', async () => {
    const { store, setSettings, flush } = setup()
    store.create('c')

    store.setChatMode('c', 'module:learning:review')
    await flush()

    expect(store.get('c')?.chatMode).toBe('module:learning:review')
    expect(setSettings).not.toHaveBeenCalled()
  })

  it('leaves the default assistant alone when asked to', async () => {
    const { store, setSettings, flush } = setup()
    store.create('c')

    store.selectAssistant('c', 'assistant-b', { rememberAsDefault: false })
    await flush()

    expect(store.get('c')?.assistantId).toBe('assistant-b')
    expect(setSettings).not.toHaveBeenCalled()
  })

  it('puts back a reasoning level without remembering it for the model when asked to', async () => {
    const { store, setSettings, flush } = setup()
    store.create('c')

    store.setReasoningLevel('c', 'low', { rememberAsDefault: false })
    await flush()

    expect(store.get('c')?.reasoningLevel).toBe('low')
    expect(setSettings).not.toHaveBeenCalled()
  })

  it("adopts the assistant's model on entering a tool mode only while the conversation is on the global model", () => {
    const { store } = setup({
      settings: makeSettings({ currentAssistantId: 'assistant-c' }),
    })
    store.create('c')
    store.selectAssistant('c', 'assistant-b', { rememberAsDefault: false })
    store.setModel('c', 'model-default')
    store.setChatMode('c', 'ask')

    store.setChatMode('c', 'max')
    expect(store.get('c')?.modelId).toBe('model-b')

    store.setModel('c', 'model-a')
    store.setChatMode('c', 'agent')
    expect(store.get('c')?.modelId).toBe('model-a')
  })

  it('copies a conversation into a branch', () => {
    const { store } = setup()
    store.create('source')
    store.setYolo('source', 'max', false)

    store.fork('source', 'branch')

    expect(store.get('branch')).toEqual(store.get('source'))
  })

  it('refuses a command on a conversation it has not opened', () => {
    const { store } = setup()

    expect(() => store.setModel('unknown', 'model-a')).toThrow()
  })
})

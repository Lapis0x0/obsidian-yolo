jest.mock('obsidian', () => ({ Platform: { isDesktop: true } }))

import { ConversationPreferencesStore } from '../../core/conversation/conversationPreferencesStore'
import type { RegisteredModuleChatModeV1 } from '../../core/modules/moduleChatModeRegistry'
import type { ChatManager } from '../../database/json/chat/ChatManager'
import type { ChatConversation } from '../../database/json/chat/types'
import { CHAT_SCHEMA_VERSION } from '../../database/json/chat/types'
import type { YoloSettings } from '../../settings/schema/setting.types'

import { ConversationPreferencesController } from './ConversationPreferencesController'

const settings = {
  chatModelId: 'model-default',
  currentAssistantId: 'assistant-a',
  assistants: [
    { id: 'assistant-a', name: 'A', modelId: 'model-a' },
    { id: 'assistant-b', name: 'B', modelId: 'model-b' },
  ],
  chatModels: [{ id: 'model-default' }, { id: 'model-a' }, { id: 'model-b' }],
  chatOptions: {
    chatMode: 'agent',
    agentYoloEnabled: false,
    maxYoloEnabled: true,
    reasoningLevelByModelId: { 'model-b': 'high' },
  },
} as unknown as YoloSettings

function setup(files: Record<string, ChatConversation> = {}) {
  const stored = new Map(Object.entries(files))
  const store = new ConversationPreferencesStore({
    getSettings: () => settings,
    setSettings: async () => true,
    getChatManager: () =>
      ({
        findById: async (id: string) => stored.get(id) ?? null,
        mutateChat: async () => null,
      }) as unknown as ChatManager,
  })
  let moduleChatModes: readonly RegisteredModuleChatModeV1[] = []
  const makeController = (conversationId: string) => {
    const controller = new ConversationPreferencesController(conversationId, {
      store,
      getSettings: () => settings,
      getModuleChatModes: () => moduleChatModes,
    })
    controller.connect()
    return controller
  }
  return {
    store,
    makeController,
    setModuleChatModes: (next: readonly RegisteredModuleChatModeV1[]) => {
      moduleChatModes = next
    },
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('ConversationPreferencesController', () => {
  it("shows the conversation's preferences and follows changes made through the store", () => {
    const { store, makeController } = setup()
    store.create('c1')
    const controller = makeController('c1')
    const listener = jest.fn()
    controller.subscribe(listener)

    expect(controller.getSnapshot()).toMatchObject({
      conversationAssistantId: 'assistant-a',
      conversationModelId: 'model-a',
      chatMode: 'agent',
      yoloEnabled: false,
      yoloByMode: { agent: false, max: true },
    })

    store.setYolo('c1', 'agent', true)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot().yoloEnabled).toBe(true)
  })

  it('keeps two views of one conversation in step', () => {
    const { store, makeController } = setup()
    store.create('shared')
    const first = makeController('shared')
    const second = makeController('shared')

    first.toggleYolo('max', false)
    second.selectAssistant('assistant-b')

    for (const view of [first, second]) {
      expect(view.getSnapshot()).toMatchObject({
        conversationAssistantId: 'assistant-b',
        yoloByMode: { agent: false, max: false },
      })
    }
  })

  it('applies a command to the conversation shown at the time', () => {
    const { store, makeController } = setup()
    store.create('c1')
    store.create('c2')
    const controller = makeController('c1')

    controller.setActiveConversationId('c2')
    controller.toggleYolo('agent', true)

    expect(store.get('c2')?.yolo.agent).toBe(true)
    expect(store.get('c1')?.yolo.agent).toBe(false)
    expect(controller.getSnapshot().yoloEnabled).toBe(true)
  })

  it('reads the trust profile of the mode that actually runs', () => {
    const { store, makeController, setModuleChatModes } = setup()
    store.create('c1')
    store.setChatMode('c1', 'module:learning:review')
    store.setYolo('c1', 'agent', true)
    const controller = makeController('c1')

    // The module is not registered here: the conversation runs as Agent and
    // reads Agent's profile, while keeping the mode it chose.
    expect(controller.getSnapshot()).toMatchObject({
      chatMode: 'agent',
      persistedChatMode: 'module:learning:review',
      yoloEnabled: true,
    })

    setModuleChatModes([
      {
        fullModeId: 'module:learning:review',
        availability: { status: 'available' },
      } as unknown as RegisteredModuleChatModeV1,
    ])
    controller.refresh()

    expect(controller.getSnapshot().chatMode).toBe('module:learning:review')
  })

  it('falls back to an existing assistant when the stored one was deleted, without rewriting it', async () => {
    const { store, makeController } = setup({
      stored: {
        id: 'stored',
        title: 'Chat',
        messages: [],
        createdAt: 1,
        updatedAt: 1,
        schemaVersion: CHAT_SCHEMA_VERSION,
        assistantId: 'deleted-assistant',
      },
    })
    await store.open('stored')
    const controller = makeController('stored')

    expect(controller.getSnapshot().conversationAssistantId).toBe('assistant-a')
    expect(store.get('stored')?.assistantId).toBe('deleted-assistant')
  })

  it('runs a command issued while the conversation is still being read once it is', async () => {
    const { store, makeController } = setup({
      stored: {
        id: 'stored',
        title: 'Chat',
        messages: [],
        createdAt: 1,
        updatedAt: 1,
        schemaVersion: CHAT_SCHEMA_VERSION,
        overrides: { maxYoloEnabled: false },
      },
    })
    const controller = makeController('stored')

    controller.toggleYolo('agent', true)
    await flush()

    expect(store.get('stored')?.yolo).toEqual({ agent: true, max: false })
  })

  it('tells the input draft when a command brought a different model', () => {
    const { store, makeController } = setup()
    store.create('c1')
    const controller = makeController('c1')
    const onModelChanged = jest.fn()
    const unsubscribe = controller.onModelChanged(onModelChanged)

    controller.setReasoningLevel('low')
    expect(onModelChanged).not.toHaveBeenCalled()

    controller.selectAssistant('assistant-b')
    expect(onModelChanged).toHaveBeenLastCalledWith('high')

    unsubscribe()
    controller.setModel('model-default')
    expect(onModelChanged).toHaveBeenCalledTimes(1)
  })

  it('gives a branch copy the same preferences', () => {
    const { store, makeController } = setup()
    store.create('source')
    store.setModel('source', 'model-b')
    const controller = makeController('source')

    expect(controller.forkConversation('branch')).toBe('high')
    expect(store.get('branch')).toEqual(store.get('source'))
  })

  it('stops following the store once disconnected', () => {
    const { store } = setup()
    store.create('c1')
    const controller = new ConversationPreferencesController('c1', {
      store,
      getSettings: () => settings,
      getModuleChatModes: () => [],
    })
    const disconnect = controller.connect()
    const listener = jest.fn()
    controller.subscribe(listener)

    disconnect()
    store.setYolo('c1', 'agent', true)
    expect(listener).not.toHaveBeenCalled()

    controller.connect()
    expect(controller.getSnapshot().yoloEnabled).toBe(true)
  })
})

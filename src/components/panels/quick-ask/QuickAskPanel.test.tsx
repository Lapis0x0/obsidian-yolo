let stateSlots: unknown[] = []
let stateCursor = 0
let refSlots: Array<{ current: unknown }> = []
let refCursor = 0
let recordedEffects: Array<{ effect: React.EffectCallback; deps?: unknown[] }> =
  []
let previousEffectDeps: Array<unknown[] | undefined> = []
let activeCleanups: Array<(() => void) | undefined> = []

function resetHookHarness() {
  for (const cleanup of activeCleanups) {
    cleanup?.()
  }
  stateSlots = []
  stateCursor = 0
  refSlots = []
  refCursor = 0
  recordedEffects = []
  previousEffectDeps = []
  activeCleanups = []
}

function areDepsEqual(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return false
  return prev.every((value, index) => Object.is(value, next[index]))
}

function flushRecordedEffects() {
  const currentEffects = recordedEffects
  recordedEffects = []
  currentEffects.forEach(({ effect, deps }, index) => {
    if (
      index < previousEffectDeps.length &&
      areDepsEqual(previousEffectDeps[index], deps)
    ) {
      return
    }
    activeCleanups[index]?.()
    const cleanup = effect()
    activeCleanups[index] = typeof cleanup === 'function' ? cleanup : undefined
    previousEffectDeps[index] = deps
  })
}

jest.mock('react', () => {
  const actual = jest.requireActual('react')
  const mocked = {
    ...actual,
    useState: <T,>(initialState: T | (() => T)) => {
      const slot = stateCursor++
      if (!(slot in stateSlots)) {
        stateSlots[slot] =
          typeof initialState === 'function'
            ? (initialState as () => T)()
            : initialState
      }
      const setState = (next: T | ((prev: T) => T)) => {
        stateSlots[slot] =
          typeof next === 'function'
            ? (next as (prev: T) => T)(stateSlots[slot] as T)
            : next
      }
      return [stateSlots[slot] as T, setState] as const
    },
    useRef: <T,>(initialValue: T) => {
      const slot = refCursor++
      if (!(slot in refSlots)) {
        refSlots[slot] = { current: initialValue }
      }
      return refSlots[slot] as React.MutableRefObject<T>
    },
    useLayoutEffect: (effect: React.EffectCallback, deps?: unknown[]) => {
      recordedEffects.push({ effect, deps })
    },
    useEffect: (effect: React.EffectCallback, deps?: unknown[]) => {
      recordedEffects.push({ effect, deps })
    },
    useSyncExternalStore: <T,>(
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
      getServerSnapshot?: () => T,
    ) =>
      actual.useSyncExternalStore(
        subscribe,
        getSnapshot,
        getServerSnapshot ?? getSnapshot,
      ),
  }
  return {
    __esModule: true,
    ...mocked,
    default: mocked,
  }
})

jest.mock('uuid', () => ({
  v4: () => 'quick-ask-conv-1',
}))

jest.mock('lodash.isequal', () => ({
  __esModule: true,
  default: jest.requireActual('lodash.isequal'),
}))

jest.mock('clsx', () => ({
  __esModule: true,
  default: (...args: unknown[]) => args.filter(Boolean).join(' '),
}))

jest.mock('@radix-ui/react-dropdown-menu', () => ({
  Root: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Trigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock('@radix-ui/react-popover', () => ({
  Root: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Anchor: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock('../../../contexts/app-context', () => ({
  useApp: () => ({
    vault: { getAbstractFileByPath: jest.fn(), getFileByPath: jest.fn() },
    workspace: { getActiveFile: jest.fn(), getLeaf: jest.fn() },
  }),
}))

jest.mock('../../../contexts/language-context', () => ({
  useLanguage: () => ({
    t: (_key: string, fallback?: string) => fallback ?? '',
  }),
}))

jest.mock('../../../contexts/mcp-context', () => ({
  useMcp: () => ({
    getMcpManager: jest.fn().mockResolvedValue({}),
  }),
}))

jest.mock('../../../contexts/settings-context', () => ({
  useSettings: () => ({
    settings: {
      assistants: [
        {
          id: 'default-assistant',
          name: 'Default',
          systemPrompt: '',
        },
      ],
      quickAskAssistantId: 'default-assistant',
      chatModelId: 'model-1',
      chatModels: [
        {
          id: 'model-1',
          providerId: 'openai',
          model: 'gpt-4o',
          enable: true,
        },
      ],
      chatOptions: {
        agentYoloEnabled: false,
        reasoningLevelByModelId: {},
      },
      continuationOptions: {
        quickAskMode: 'ask',
        quickAskAutoDockToTopRight: false,
      },
      skills: {
        disabledSkillIds: [],
      },
      mcp: {
        discoveredCatalogs: {},
      },
    },
    setSettings: jest.fn(),
  }),
}))

jest.mock('../../../core/llm/manager', () => ({
  getChatModelClient: () => ({
    providerClient: {},
    model: { id: 'model-1', providerId: 'openai', model: 'gpt-4o' },
  }),
}))

jest.mock('../../../core/skills/liteSkills', () => ({
  listLiteSkillEntries: jest.fn().mockResolvedValue([]),
}))

jest.mock('../../../utils/chat/requestContextBuilder', () => ({
  RequestContextBuilder: jest.fn().mockImplementation(() => ({
    compileUserMessagePrompt: jest
      .fn()
      .mockResolvedValue({ promptContent: 'Provide suggestions' }),
  })),
}))

jest.mock('../../../hooks/useChatHistory', () => ({
  useChatHistory: () => ({
    createOrUpdateConversationImmediately: jest
      .fn()
      .mockResolvedValue(undefined),
    generateConversationTitle: jest.fn().mockResolvedValue(undefined),
  }),
}))

jest.mock('../../../hooks/useLiteSkillEntries', () => ({
  useLiteSkillEntries: () => [],
}))

jest.mock(
  '../../../features/editor/selection-highlight/selectionHighlightController',
  () => ({
    selectionHighlightController: {
      updateVisualByOwner: jest.fn(),
      clearByOwner: jest.fn(),
    },
  }),
)

jest.mock('../../chat-view/useAutoScroll', () => ({
  useAutoScroll: () => ({
    autoScrollToBottom: jest.fn(),
    forceScrollToBottom: jest.fn(),
    isAutoFollowEnabled: true,
  }),
}))

jest.mock('../../chat-view/useActiveDiffReview', () => ({
  useActiveDiffReview: () => ({
    activeReview: null,
    revealActiveReview: () => undefined,
  }),
  isFsEditAwaitingReview: () => false,
}))

jest.mock('../../chat-view/TransitioningMarkdown', () => ({
  __esModule: true,
  default: ({ content }: { content: string }) => <div>{content}</div>,
}))

jest.mock('../../chat-view/ObsidianMarkdown', () => ({
  ObsidianCodeBlock: () => null,
  ObsidianMarkdown: () => null,
}))

jest.mock('../../chat-view/tool-cards/LiveTaskCard', () => ({
  LiveTaskCard: () => null,
}))

jest.mock('../../chat-view/tool-cards/SubagentCard', () => ({
  SubagentCard: () => null,
}))

jest.mock('../../chat-view/tool-cards/CliSubagentCard', () => ({
  CliSubagentCard: () => null,
}))

jest.mock('../../chat-view/UserMessageItem', () => ({
  __esModule: true,
  default: () => <div data-testid="quick-ask-user-message" />,
}))

let timelineProbe: (() => React.ReactNode) | null = null

jest.mock('../../chat-view/SharedConversationSurface', () => ({
  SharedConversationSurface: ({
    items,
    renderItem,
  }: {
    items: Array<{ renderKey: string }>
    renderItem: (item: { renderKey: string }, index: number) => React.ReactNode
  }) => (
    <div data-testid="quick-ask-conversation-surface">
      {timelineProbe ? timelineProbe() : null}
      {items.map((item, index) => (
        <div key={item.renderKey}>{renderItem(item, index)}</div>
      ))}
    </div>
  ),
}))

jest.mock('../../chat-view/chat-input/MessageInputCore', () => {
  const ReactActual = jest.requireActual('react')
  return {
    __esModule: true,
    default: ReactActual.forwardRef(function MockMessageInputCore() {
      return <div data-testid="quick-ask-input" />
    }),
  }
})

jest.mock('../../chat-view/chat-input/ChatModeSelect', () => ({
  ChatModeSelect: () => null,
}))

jest.mock('../../chat-view/chat-input/ModelSelect', () => ({
  ModelSelect: () => null,
}))

jest.mock('../../chat-view/chat-input/ReasoningSelect', () => ({
  ReasoningSelect: () => null,
  supportsReasoning: () => false,
}))

jest.mock('../../chat-view/chat-input/SubmitButton', () => ({
  SubmitButton: ({ isGenerating }: { isGenerating?: boolean }) => (
    <button
      type="button"
      data-testid="quick-ask-submit"
      data-generating={String(Boolean(isGenerating))}
    />
  ),
}))

jest.mock('../../common/popover', () => ({
  YoloDropdownContent: () => null,
  YoloPopoverContent: () => null,
}))

jest.mock('./AssistantSelectMenu', () => ({
  AssistantSelectMenu: () => null,
}))

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import type {
  AgentConversationState,
  AgentConversationStateSubscriber,
} from '../../../core/agent/service'
import type {
  ChatRuntimeActions,
  ConversationRef,
} from '../../../core/cli-runtime'
import type YoloPlugin from '../../../main'
import type {
  ChatAssistantMessage,
  ChatMessage,
  ChatToolMessage,
  ChatUserMessage,
} from '../../../types/chat'
import {
  ToolCallResponseStatus,
  createCompleteToolCallArguments,
} from '../../../types/tool-call.types'
import { useChatRuntimeActions } from '../../chat-view/chat-runtime-actions-context'

import { QuickAskErrorBoundary } from './QuickAskErrorBoundary'
import { QuickAskPanel } from './QuickAskPanel'

function createMockAgentService() {
  const listeners = new Set<AgentConversationStateSubscriber>()
  let currentState: AgentConversationState = {
    conversationId: 'quick-ask-conv-1',
    status: 'idle',
    messages: [],
  }
  const unsubscribe = jest.fn(() => {
    listeners.clear()
  })

  return {
    listeners,
    unsubscribe,
    emit(next: AgentConversationState) {
      currentState = next
      for (const listener of listeners) {
        listener(next)
      }
    },
    getState: jest.fn(() => currentState),
    run: jest.fn(async () => undefined),
    subscribe: jest.fn(
      (
        _conversationId: string,
        listener: AgentConversationStateSubscriber,
        options?: { emitCurrent?: boolean },
      ) => {
        listeners.add(listener)
        if (options?.emitCurrent) {
          listener(currentState)
        }
        return unsubscribe
      },
    ),
    abortConversation: jest.fn(),
    abortToolCall: jest.fn(() => true),
    approveToolCall: jest.fn(async () => true),
    rejectToolCall: jest.fn(() => true),
    answerUserQuestion: jest.fn(async () => ({ kind: 'continued' as const })),
    cancelAskUserQuestion: jest.fn(() => true),
    getSystemPromptSnapshotStore: jest.fn(() => ({})),
    getPromptSourceWatcher: jest.fn(() => ({
      getRevision: jest.fn(() => 0),
      setWatchedPaths: jest.fn(),
    })),
    getRenderStream: jest.fn(() => null),
    subscribeRenderStream: jest.fn(() => () => {}),
  }
}

function createMockPlugin(
  agentService: ReturnType<typeof createMockAgentService>,
): YoloPlugin {
  const emptySnapshot = Object.freeze([])
  const moduleToolSetRegistry = {
    subscribe: () => () => {},
    getSnapshot: () => emptySnapshot,
  }
  return {
    getAgentService: () => agentService,
    getModuleToolSetRegistry: () => moduleToolSetRegistry,
  } as unknown as YoloPlugin
}

function renderPanel(element: React.ReactElement): string {
  stateCursor = 0
  refCursor = 0
  recordedEffects = []
  return renderToStaticMarkup(element)
}

async function flushMicrotasks() {
  for (let i = 0; i < 12; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

const sampleUserMessage: ChatUserMessage = {
  role: 'user',
  id: 'user-1',
  content: null,
  promptContent: 'Provide suggestions',
  mentionables: [],
}

describe('QuickAskPanel', () => {
  let prevWindow: unknown

  beforeEach(() => {
    resetHookHarness()
    timelineProbe = null
    prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }
  })

  afterEach(() => {
    resetHookHarness()
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      ;(globalThis as { window?: unknown }).window = prevWindow
    }
  })

  it('subscribes to its conversation once for the lifetime of the panel', () => {
    const agentService = createMockAgentService()
    const plugin = createMockPlugin(agentService)

    renderPanel(
      <QuickAskPanel
        plugin={plugin}
        capabilities={{ edit: false }}
        editor={null}
        view={null}
        contextText=""
        fileTitle="Test.md"
        onClose={jest.fn()}
      />,
    )
    flushRecordedEffects()

    expect(agentService.subscribe).toHaveBeenCalledTimes(1)
    expect(agentService.subscribe).toHaveBeenCalledWith(
      'quick-ask-conv-1',
      expect.any(Function),
      { emitCurrent: false },
    )
  })

  it('wraps the conversation timeline in ChatRuntimeActionsProvider and renders reasoning + ToolMessage without tripping QuickAskErrorBoundary', async () => {
    const agentService = createMockAgentService()
    const plugin = createMockPlugin(agentService)

    let defaultBinding:
      | { actions: ChatRuntimeActions; conversation: ConversationRef }
      | undefined
    let scopedBinding:
      | { actions: ChatRuntimeActions; conversation: ConversationRef }
      | undefined

    function RuntimeActionsProbe() {
      defaultBinding = useChatRuntimeActions()
      scopedBinding = useChatRuntimeActions('subagent-conv-1')
      return <span data-testid="probe-ok">ok</span>
    }

    timelineProbe = () => <RuntimeActionsProbe />

    const element = (
      <QuickAskErrorBoundary
        containerRef={React.createRef<HTMLDivElement>()}
        onClose={jest.fn()}
        onRenderError={jest.fn()}
      >
        <QuickAskPanel
          plugin={plugin}
          capabilities={{ edit: false }}
          editor={null}
          view={null}
          contextText=""
          fileTitle="Test.md"
          initialPrompt="Provide suggestions"
          autoSend
          onClose={jest.fn()}
        />
      </QuickAskErrorBoundary>
    )

    // First render kicks off autoSend -> sets chatMessages -> flips hasMessages
    renderPanel(element)
    flushRecordedEffects()
    await flushMicrotasks()

    // Second render mounts SharedConversationSurface
    renderPanel(element)
    flushRecordedEffects()
    expect(agentService.subscribe).toHaveBeenCalledTimes(1)

    const assistantWithReasoning: ChatAssistantMessage = {
      role: 'assistant',
      id: 'assistant-1',
      content: 'Here are my suggestions.',
      reasoning: 'Step 1: inspect the note.',
      metadata: {
        generationState: 'completed',
        reasoningDurationMs: 3000,
      },
    }
    const toolMessage: ChatToolMessage = {
      role: 'tool',
      id: 'tool-msg-1',
      toolCalls: [
        {
          request: {
            id: 'call-1',
            name: 'yolo_local__fs_read',
            arguments: createCompleteToolCallArguments({
              value: { paths: ['notes/test.md'] },
            }),
          },
          response: {
            status: ToolCallResponseStatus.Success,
            data: { type: 'text', text: 'content' },
          },
        },
      ],
    }

    agentService.emit({
      conversationId: 'quick-ask-conv-1',
      status: 'completed',
      messages: [sampleUserMessage, assistantWithReasoning, toolMessage],
    })

    const html = renderPanel(element)

    expect(html).toContain('data-testid="probe-ok"')
    expect(html).toContain('yolo-toolcall-container')
    expect(html).toContain('Thought')
    expect(html).not.toContain('Quick Ask failed to display')

    expect(defaultBinding?.conversation).toEqual({
      runtimeId: 'yolo',
      conversationId: 'quick-ask-conv-1',
    })
    expect(scopedBinding?.conversation).toEqual({
      runtimeId: 'yolo',
      conversationId: 'subagent-conv-1',
    })

    await defaultBinding!.actions.approveTool({
      conversation: defaultBinding!.conversation,
      toolCallId: 'tool-1',
      allowForConversation: true,
    })
    expect(agentService.approveToolCall).toHaveBeenCalledWith({
      conversationId: 'quick-ask-conv-1',
      toolCallId: 'tool-1',
      allowForConversation: true,
    })

    await scopedBinding!.actions.rejectTool({
      conversation: scopedBinding!.conversation,
      toolCallId: 'tool-2',
    })
    expect(agentService.rejectToolCall).toHaveBeenCalledWith({
      conversationId: 'subagent-conv-1',
      toolCallId: 'tool-2',
    })

    await defaultBinding!.actions.cancelQuestion({
      conversation: defaultBinding!.conversation,
      toolCallId: 'tool-3',
    })
    expect(agentService.cancelAskUserQuestion).toHaveBeenCalledWith({
      conversationId: 'quick-ask-conv-1',
      toolCallId: 'tool-3',
    })
  })

  it('keeps the turn in progress while a question waits and shows the reply that follows', async () => {
    const agentService = createMockAgentService()
    const plugin = createMockPlugin(agentService)

    const element = (
      <QuickAskErrorBoundary
        containerRef={React.createRef<HTMLDivElement>()}
        onClose={jest.fn()}
        onRenderError={jest.fn()}
      >
        <QuickAskPanel
          plugin={plugin}
          capabilities={{ edit: false }}
          editor={null}
          view={null}
          contextText=""
          fileTitle="Test.md"
          initialPrompt="Provide suggestions"
          autoSend
          onClose={jest.fn()}
        />
      </QuickAskErrorBoundary>
    )

    renderPanel(element)
    flushRecordedEffects()
    await flushMicrotasks()
    expect(agentService.run).toHaveBeenCalledTimes(1)

    renderPanel(element)
    flushRecordedEffects()

    // Initial submitMessage has already settled; emitting a paused question
    // tool call and then a resumed running turn verifies the panel-lifetime
    // subscription and AskUserQuestionPanel rendering end-to-end.
    const questionMessage: ChatToolMessage = {
      role: 'tool',
      id: 'tool-msg-ask-1',
      toolCalls: [
        {
          request: {
            id: 'ask-call-1',
            name: 'yolo_local__ask_user_question',
            arguments: createCompleteToolCallArguments({
              value: {
                questions: [
                  {
                    id: 'q1',
                    prompt: 'Which tone do you prefer?',
                    inputType: 'free_text',
                  },
                ],
              },
            }),
          },
          response: {
            status: ToolCallResponseStatus.AwaitingUserInput,
          },
        },
      ],
    }

    const pausedMessages: ChatMessage[] = [sampleUserMessage, questionMessage]
    agentService.emit({
      conversationId: 'quick-ask-conv-1',
      status: 'completed',
      messages: pausedMessages,
    })

    const pausedHtml = renderPanel(element)
    expect(pausedHtml).toContain('Which tone do you prefer?')
    expect(pausedHtml).not.toContain('Quick Ask failed to display')
    expect(pausedHtml).toContain('data-generating="true"')

    // Resumed continuation turn emitted after submitMessage already returned
    const resumedReply: ChatAssistantMessage = {
      role: 'assistant',
      id: 'assistant-resumed-1',
      content: 'Using a concise tone.',
      metadata: { generationState: 'streaming' },
    }
    agentService.emit({
      conversationId: 'quick-ask-conv-1',
      status: 'running',
      messages: [...pausedMessages, resumedReply],
    })

    const resumedHtml = renderPanel(element)
    expect(resumedHtml).toContain('data-generating="true"')
    expect(resumedHtml).not.toContain('Quick Ask failed to display')

    agentService.emit({
      conversationId: 'quick-ask-conv-1',
      status: 'completed',
      messages: [
        sampleUserMessage,
        { ...resumedReply, metadata: { generationState: 'completed' } },
      ],
    })
    expect(renderPanel(element)).toContain('data-generating="false"')
  })
})

import {
  ChatConversationCompactionState,
  ChatMessage,
  ChatUserMessage,
} from '../../types/chat'
import { ToolCallResponseStatus } from '../../types/tool-call.types'

import { backgroundTaskCompletionBus } from './background-task/completion-bus'
import { CHAT_RUN } from './run-kind'
import {
  type AgentConversationState,
  AgentSessionService,
  RUNNING_PERSIST_MIN_INTERVAL_MS,
  buildAgentConversationRunSummary,
  mergeVisibleMessages,
  resolveVisibleHistoryPrefix,
} from './service'
import { subagentTaskRegistry } from './subagent/task-registry'
import type { SubagentTaskRecord } from './subagent/types'
import { AgentRuntimeRunInput } from './types'

type MockRuntimeInstance = {
  abort: jest.Mock
  run: jest.Mock<Promise<void>, [AgentRuntimeRunInput]>
  subscribe: jest.Mock<
    () => void,
    [(snapshot: { messages: ChatMessage[] }) => void]
  >
  emitSnapshot: (
    messages: ChatMessage[],
    compaction?: ChatConversationCompactionState,
  ) => void
  resolveRun: () => void
  rejectRun: (error: Error) => void
  getRunInput: () => AgentRuntimeRunInput | null
}

type AgentServiceInternals = {
  conversationEntries: Map<string, unknown>
  runEntriesByKey: Map<string, unknown>
  foregroundToolAbortersByConversation: Map<string, unknown>
  persistTimers: Map<string, unknown>
  pendingBackgroundTaskResults: Map<string, unknown>
  pendingUserMessagesByKey: Map<string, unknown>
  continuationScheduledByKey: Set<string>
}

const getAgentServiceInternals = (
  service: AgentSessionService,
): AgentServiceInternals => service as unknown as AgentServiceInternals

const runtimeInstances: MockRuntimeInstance[] = []

jest.mock('./native-runtime', () => ({
  NativeAgentRuntime: jest.fn().mockImplementation(() => {
    let subscriber:
      | ((snapshot: {
          messages: ChatMessage[]
          compaction: ChatConversationCompactionState
          pendingCompactionAnchorMessageId: null
        }) => void)
      | null = null
    let resolveRun: (() => void) | null = null
    let rejectRun: ((error: Error) => void) | null = null
    let capturedInput: AgentRuntimeRunInput | null = null
    const runPromise = new Promise<void>((resolve, reject) => {
      resolveRun = resolve
      rejectRun = reject
    })

    const instance: MockRuntimeInstance = {
      abort: jest.fn(),
      run: jest.fn((input: AgentRuntimeRunInput) => {
        capturedInput = input
        return runPromise
      }),
      subscribe: jest.fn((callback) => {
        subscriber = callback
        return () => {
          subscriber = null
        }
      }),
      emitSnapshot: (messages, compaction = []) => {
        subscriber?.({
          messages,
          compaction,
          pendingCompactionAnchorMessageId: null,
        })
      },
      resolveRun: () => {
        resolveRun?.()
      },
      rejectRun: (error: Error) => {
        rejectRun?.(error)
      },
      getRunInput: () => capturedInput,
    }

    runtimeInstances.push(instance)
    return instance
  }),
}))

const createStreamingMessages = (): ChatMessage[] => [
  {
    role: 'user',
    id: 'user-1',
    content: null,
    promptContent: 'hello',
    mentionables: [],
  },
  {
    role: 'assistant',
    id: 'assistant-1',
    content: '',
    metadata: {
      generationState: 'streaming',
    },
  },
  {
    role: 'tool',
    id: 'tool-1',
    toolCalls: [
      {
        request: {
          id: 'tool-call-1',
          name: 'local:fs_read',
        },
        response: {
          status: ToolCallResponseStatus.Running,
        },
      },
      {
        request: {
          id: 'tool-call-2',
          name: 'local:fs_write',
        },
        response: {
          status: ToolCallResponseStatus.PendingApproval,
        },
      },
    ],
  },
]

describe('AgentSessionService abort handling', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  it('marks streaming assistant and active tool calls as aborted immediately', async () => {
    const service = new AgentSessionService()
    const abortController = new AbortController()

    const runPromise = service.run({
      conversationId: 'conversation-1',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-1',
        messages: [createStreamingMessages()[0]],
        abortSignal: abortController.signal,
      } as never,
    })

    const runtime = runtimeInstances[0]
    runtime.emitSnapshot(createStreamingMessages())

    abortController.abort()
    expect(service.abortConversation('conversation-1')).toBe(true)

    const state = service.getState('conversation-1')
    const assistantMessage = state.messages.find(
      (message) => message.role === 'assistant',
    )
    const toolMessage = state.messages.find(
      (message) => message.role === 'tool',
    )

    expect(runtime.abort).toHaveBeenCalledTimes(1)
    expect(state.status).toBe('aborted')
    expect(assistantMessage).toMatchObject({
      role: 'assistant',
      metadata: {
        generationState: 'aborted',
      },
    })
    expect(toolMessage).toMatchObject({
      role: 'tool',
      toolCalls: [
        { response: { status: ToolCallResponseStatus.Aborted } },
        { response: { status: ToolCallResponseStatus.Aborted } },
      ],
    })

    runtime.resolveRun()
    await runPromise
  })

  it('preserves aborted state when a late snapshot still reports streaming', async () => {
    const service = new AgentSessionService()
    const abortController = new AbortController()

    const runPromise = service.run({
      conversationId: 'conversation-2',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-2',
        messages: [createStreamingMessages()[0]],
        abortSignal: abortController.signal,
      } as never,
    })

    const runtime = runtimeInstances[0]
    runtime.emitSnapshot(createStreamingMessages())

    abortController.abort()
    service.abortConversation('conversation-2')
    runtime.emitSnapshot(createStreamingMessages())

    const state = service.getState('conversation-2')
    const assistantMessage = state.messages.find(
      (message) => message.role === 'assistant',
    )
    const toolMessage = state.messages.find(
      (message) => message.role === 'tool',
    )

    expect(assistantMessage).toMatchObject({
      role: 'assistant',
      metadata: {
        generationState: 'aborted',
      },
    })
    expect(toolMessage).toMatchObject({
      role: 'tool',
      toolCalls: [
        { response: { status: ToolCallResponseStatus.Aborted } },
        { response: { status: ToolCallResponseStatus.Aborted } },
      ],
    })

    runtime.resolveRun()
    await runPromise
  })

  it('keeps the existing branch in place while a branch retry is starting', async () => {
    const service = new AgentSessionService()
    const userMessage: ChatMessage = {
      role: 'user',
      id: 'user-1',
      content: null,
      promptContent: 'hello',
      mentionables: [],
    }
    const branchAResponse: ChatMessage = {
      role: 'assistant',
      id: 'assistant-a',
      content: 'branch a',
      metadata: {
        generationState: 'completed',
        sourceUserMessageId: 'user-1',
        branchId: 'branch-a',
      },
    }
    const branchBResponse: ChatMessage = {
      role: 'assistant',
      id: 'assistant-b-old',
      content: 'branch b old',
      metadata: {
        generationState: 'completed',
        sourceUserMessageId: 'user-1',
        branchId: 'branch-b',
      },
    }

    service.replaceConversationMessages('conversation-3', [
      userMessage,
      branchAResponse,
      branchBResponse,
    ])

    const runPromise = service.run({
      conversationId: 'conversation-3',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-3',
        branchId: 'branch-b',
        sourceUserMessageId: 'user-1',
        messages: [userMessage],
        requestMessages: [userMessage],
      } as never,
    })

    expect(service.getState('conversation-3').messages).toEqual([
      userMessage,
      branchAResponse,
      {
        ...branchBResponse,
        metadata: {
          ...branchBResponse.metadata,
          branchRunStatus: 'running',
          branchWaitingApproval: false,
        },
      },
    ])

    const runtime = runtimeInstances[0]
    runtime.emitSnapshot([
      {
        role: 'assistant',
        id: 'assistant-b-new',
        content: 'branch b new',
        metadata: {
          generationState: 'streaming',
          sourceUserMessageId: 'user-1',
          branchId: 'branch-b',
        },
      },
    ])

    expect(service.getState('conversation-3').messages).toEqual([
      userMessage,
      branchAResponse,
      {
        role: 'assistant',
        id: 'assistant-b-new',
        content: 'branch b new',
        metadata: {
          generationState: 'streaming',
          sourceUserMessageId: 'user-1',
          branchId: 'branch-b',
        },
      },
    ])

    runtime.resolveRun()
    await runPromise
  })

  it('aborting a single tool call keeps the run alive (issue #338)', async () => {
    const service = new AgentSessionService()
    const mcpAbortToolCall = jest.fn()

    const runPromise = service.run({
      conversationId: 'conversation-parallel',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-parallel',
        messages: [createStreamingMessages()[0]],
        mcpManager: { abortToolCall: mcpAbortToolCall },
      } as never,
    })

    const runtime = runtimeInstances[0]
    runtime.emitSnapshot([
      createStreamingMessages()[0],
      {
        role: 'assistant',
        id: 'assistant-1',
        content: '',
        metadata: { generationState: 'streaming' },
      },
      {
        role: 'tool',
        id: 'tool-1',
        toolCalls: [
          {
            request: { id: 'tool-call-1', name: 'local:fs_read' },
            response: { status: ToolCallResponseStatus.Running },
          },
          {
            request: { id: 'tool-call-2', name: 'local:fs_read' },
            response: { status: ToolCallResponseStatus.Running },
          },
        ],
      },
    ])

    expect(
      service.abortToolCall({
        conversationId: 'conversation-parallel',
        toolCallId: 'tool-call-1',
      }),
    ).toBe(true)

    expect(mcpAbortToolCall).toHaveBeenCalledWith('tool-call-1')
    expect(runtime.abort).not.toHaveBeenCalled()

    const state = service.getState('conversation-parallel')
    expect(state.status).toBe('running')

    const toolMessage = state.messages.find(
      (message) => message.role === 'tool',
    )
    expect(toolMessage).toMatchObject({
      role: 'tool',
      toolCalls: [
        { response: { status: ToolCallResponseStatus.Aborted } },
        { response: { status: ToolCallResponseStatus.Running } },
      ],
    })

    runtime.resolveRun()
    await runPromise
  })
})

describe('AgentSessionService assistant render stream separation', () => {
  const makeStreamingAssistantMessage = (
    content: string,
    options?: Partial<Extract<ChatMessage, { role: 'assistant' }>>,
  ): ChatMessage => ({
    role: 'assistant',
    id: 'assistant-streaming',
    content,
    reasoning: options?.reasoning,
    metadata: {
      generationState: 'streaming',
      ...options?.metadata,
    },
    toolCallRequests: options?.toolCallRequests,
    annotations: options?.annotations,
  })

  beforeEach(() => {
    runtimeInstances.length = 0
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  })

  it('keeps pure display deltas out of the conversation snapshot and routes them to the render stream', async () => {
    const service = new AgentSessionService()
    const publishedStates: ChatMessage[][] = []
    service.subscribe(
      'conv-streaming-publish',
      (state) => {
        publishedStates.push(state.messages)
      },
      { emitCurrent: false },
    )

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-streaming-publish',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-streaming-publish', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    // Streaming deltas replace the message reference immutably (matching the
    // real runtime's contract) rather than mutating one shared object, so
    // each snapshot below is a distinct object with the same metadata
    // reference — a render-stream-only content change.
    const firstAssistantMessage = makeStreamingAssistantMessage('a') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, firstAssistantMessage])
    expect(publishedStates).toHaveLength(2)
    const firstPublishedAssistant = publishedStates.at(-1)?.at(-1)

    const secondAssistantMessage = { ...firstAssistantMessage, content: 'ab' }
    runtime.emitSnapshot([userMessage, secondAssistantMessage])
    const thirdAssistantMessage = { ...secondAssistantMessage, content: 'abc' }
    runtime.emitSnapshot([userMessage, thirdAssistantMessage])

    // No frame publish, no timer publish: the snapshot keeps the last
    // structural fold value...
    jest.advanceTimersByTime(64)
    expect(publishedStates).toHaveLength(2)
    expect(firstPublishedAssistant).toMatchObject({
      role: 'assistant',
      content: 'a',
    })

    // ...while the render stream and the authoritative state both carry the
    // latest text.
    expect(
      service.getAssistantRenderStream(
        'conv-streaming-publish',
        'assistant-streaming',
      ),
    ).toMatchObject({ content: 'abc', phase: 'streaming', revision: 1 })
    expect(
      service.getState('conv-streaming-publish').messages.at(-1),
    ).toMatchObject({ role: 'assistant', content: 'abc' })

    runtime.resolveRun()
    await runPromise

    // The terminal fold carries the same text and settles the stream.
    expect(publishedStates.at(-1)?.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'abc',
    })
    expect(
      service.getAssistantRenderStream(
        'conv-streaming-publish',
        'assistant-streaming',
      ),
    ).toBeUndefined()
  })

  it('folds the first appearance of content back into the snapshot', async () => {
    const service = new AgentSessionService()
    const publishedStates: ChatMessage[][] = []
    service.subscribe(
      'conv-first-appearance',
      (state) => {
        publishedStates.push(state.messages)
      },
      { emitCurrent: false },
    )

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-first-appearance',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-first-appearance', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    // The shell arrives with no text at all — the tree's "does this message
    // render anything" gates read the snapshot, so the first real character
    // has to fold back even though it is a display-only field.
    const shell = makeStreamingAssistantMessage('') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, shell])
    const publishesAfterShell = publishedStates.length

    runtime.emitSnapshot([userMessage, { ...shell, content: 'H' }])
    expect(publishedStates).toHaveLength(publishesAfterShell + 1)
    expect(publishedStates.at(-1)?.at(-1)).toMatchObject({ content: 'H' })

    runtime.emitSnapshot([userMessage, { ...shell, content: 'He' }])
    expect(publishedStates).toHaveLength(publishesAfterShell + 1)

    runtime.resolveRun()
    await runPromise
  })

  // 折回判据必须与树上的展示 gate 完全一致（它们一律是 `trim().length > 0`）。
  // 按 `length` 判定时，provider 先吐出的换行/空格会白白消耗掉唯一一次折回，
  // 等真正的第一个可见字符到来时反而只走 stream，gate 整段生成期间不翻转。
  it('folds on the first visible character, not on leading whitespace', async () => {
    const service = new AgentSessionService()
    const publishedStates: ChatMessage[][] = []
    service.subscribe(
      'conv-whitespace-first',
      (state) => {
        publishedStates.push(state.messages)
      },
      { emitCurrent: false },
    )

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-whitespace-first',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-whitespace-first', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const shell = makeStreamingAssistantMessage('') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, shell])
    const publishesAfterShell = publishedStates.length

    // 纯空白：树上没有任何 gate 会因此翻转，不该消耗折回。
    runtime.emitSnapshot([userMessage, { ...shell, content: '\n' }])
    runtime.emitSnapshot([userMessage, { ...shell, content: '\n ' }])
    runtime.emitSnapshot([userMessage, { ...shell, content: '\n \n\n' }])
    expect(publishedStates).toHaveLength(publishesAfterShell)

    // 第一个可见字符：这才是 gate 翻转的时刻，必须折回一次。
    runtime.emitSnapshot([userMessage, { ...shell, content: '\n \n\nH' }])
    expect(publishedStates).toHaveLength(publishesAfterShell + 1)
    expect(publishedStates.at(-1)?.at(-1)).toMatchObject({
      content: '\n \n\nH',
    })

    // 之后回到纯增量。
    runtime.emitSnapshot([userMessage, { ...shell, content: '\n \n\nHe' }])
    expect(publishedStates).toHaveLength(publishesAfterShell + 1)

    runtime.resolveRun()
    await runPromise
  })

  it('folds on the first visible reasoning character, not on leading whitespace', async () => {
    const service = new AgentSessionService()
    const publishedStates: ChatMessage[][] = []
    service.subscribe(
      'conv-whitespace-reasoning',
      (state) => {
        publishedStates.push(state.messages)
      },
      { emitCurrent: false },
    )

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-whitespace-reasoning',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-whitespace-reasoning', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const shell = makeStreamingAssistantMessage('', {
      reasoning: '',
    }) as Extract<ChatMessage, { role: 'assistant' }>
    runtime.emitSnapshot([userMessage, shell])
    const publishesAfterShell = publishedStates.length

    runtime.emitSnapshot([userMessage, { ...shell, reasoning: '\n\n' }])
    expect(publishedStates).toHaveLength(publishesAfterShell)

    runtime.emitSnapshot([userMessage, { ...shell, reasoning: '\n\nT' }])
    expect(publishedStates).toHaveLength(publishesAfterShell + 1)
    expect(publishedStates.at(-1)?.at(-1)).toMatchObject({
      reasoning: '\n\nT',
    })

    runtime.resolveRun()
    await runPromise
  })

  // 事务顺序：最终值 → 结构快照 → 定格。终态值必须是最终值本身，而不是最后
  // 一个 delta——provider 的最终结果可能重写正文、规范化 reasoning。
  it('settles the stream on the final value, after the structural snapshot', async () => {
    const service = new AgentSessionService()
    const events: string[] = []
    service.subscribe(
      'conv-terminal-final',
      (state) => {
        const last = state.messages.at(-1)
        events.push(
          `snapshot:${last?.role === 'assistant' ? last.content : ''}`,
        )
      },
      { emitCurrent: false },
    )
    service.subscribeAssistantRenderStream(
      'conv-terminal-final',
      'assistant-streaming',
      (value) => {
        events.push(`stream:${value.phase}:${value.content}`)
      },
    )

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-terminal-final',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-terminal-final', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const streamingAssistant = makeStreamingAssistantMessage('ab', {
      reasoning: 'raw  reasoning\n\n',
    }) as Extract<ChatMessage, { role: 'assistant' }>
    runtime.emitSnapshot([userMessage, streamingAssistant])
    runtime.emitSnapshot([
      userMessage,
      { ...streamingAssistant, content: 'abc' },
    ])

    const eventsBeforeFinal = events.length

    // provider 收尾：最终正文与 reasoning 都与最后一个 delta 不同。
    runtime.emitSnapshot([
      userMessage,
      {
        ...streamingAssistant,
        content: 'abc final',
        reasoning: 'normalized reasoning',
        metadata: { generationState: 'completed' as const },
      },
    ])

    expect(events.slice(eventsBeforeFinal)).toEqual([
      'stream:streaming:abc final',
      'snapshot:abc final',
      'stream:terminal:abc final',
    ])
    expect(
      service.getAssistantRenderStream(
        'conv-terminal-final',
        'assistant-streaming',
      ),
    ).toMatchObject({
      content: 'abc final',
      reasoning: 'normalized reasoning',
      phase: 'terminal',
    })

    runtime.resolveRun()
    await runPromise
  })

  it('notifies run summary subscribers on semantic events only, never on display deltas', async () => {
    const service = new AgentSessionService()
    const summarySubscriber = jest.fn()
    service.subscribeToRunSummaries(summarySubscriber)
    // Initial emit on subscribe.
    expect(summarySubscriber).toHaveBeenCalledTimes(1)

    const stateSubscriber = jest.fn()
    service.subscribe('conv-summary-routing', stateSubscriber, {
      emitCurrent: false,
    })

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-summary-routing',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-summary-routing', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const firstAssistantMessage = makeStreamingAssistantMessage('a') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, firstAssistantMessage])

    // Run start and the first assistant message are semantic events: the
    // summary flipped to active and must have been re-broadcast.
    const callsAfterFirstSnapshot = summarySubscriber.mock.calls.length
    expect(callsAfterFirstSnapshot).toBeGreaterThan(1)
    const activeSummaries = summarySubscriber.mock.calls.at(-1)?.[0] as Map<
      string,
      { isActive: boolean }
    >
    expect(activeSummaries.get('conv-summary-routing')?.isActive).toBe(true)

    // Pure display deltas reach neither state subscribers nor run summary
    // subscribers: they travel on the render stream instead.
    const stateCallsBeforeDeltas = stateSubscriber.mock.calls.length
    runtime.emitSnapshot([
      userMessage,
      { ...firstAssistantMessage, content: 'ab' },
    ])
    runtime.emitSnapshot([
      userMessage,
      { ...firstAssistantMessage, content: 'abc' },
    ])
    jest.advanceTimersByTime(64)
    expect(stateSubscriber.mock.calls.length).toBe(stateCallsBeforeDeltas)
    expect(summarySubscriber).toHaveBeenCalledTimes(callsAfterFirstSnapshot)

    // Completion is a semantic event again.
    runtime.resolveRun()
    await runPromise
    expect(summarySubscriber.mock.calls.length).toBeGreaterThan(
      callsAfterFirstSnapshot,
    )
  })

  it('publishes tool call request changes immediately and cancels pending streaming publish', async () => {
    const service = new AgentSessionService()
    const subscriber = jest.fn()
    service.subscribe('conv-tool-request-publish', subscriber, {
      emitCurrent: false,
    })

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-tool-request-publish',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-tool-request-publish', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const firstAssistantMessage = makeStreamingAssistantMessage('a') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, firstAssistantMessage])
    expect(subscriber).toHaveBeenCalledTimes(2)

    const secondAssistantMessage = { ...firstAssistantMessage, content: 'ab' }
    runtime.emitSnapshot([userMessage, secondAssistantMessage])
    expect(subscriber).toHaveBeenCalledTimes(2)

    const thirdAssistantMessage = {
      ...secondAssistantMessage,
      toolCallRequests: [
        {
          id: 'call-1',
          name: 'local:fs_read',
          arguments: { kind: 'complete' as const, value: {} },
        },
      ],
    }
    runtime.emitSnapshot([userMessage, thirdAssistantMessage])
    expect(subscriber).toHaveBeenCalledTimes(3)

    jest.advanceTimersByTime(16)
    expect(subscriber).toHaveBeenCalledTimes(3)

    runtime.resolveRun()
    await runPromise
  })

  it('publishes completion immediately and cancels pending streaming publish', async () => {
    const service = new AgentSessionService()
    const subscriber = jest.fn()
    service.subscribe('conv-complete-publish', subscriber, {
      emitCurrent: false,
    })

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-complete-publish',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-complete-publish', [userMessage]),
    })
    const runtime = runtimeInstances[0]

    const firstAssistantMessage = makeStreamingAssistantMessage('a') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >
    runtime.emitSnapshot([userMessage, firstAssistantMessage])
    runtime.emitSnapshot([
      userMessage,
      { ...firstAssistantMessage, content: 'ab' },
    ])
    expect(subscriber).toHaveBeenCalledTimes(2)

    runtime.resolveRun()
    await runPromise

    const callsAfterCompletion = subscriber.mock.calls.length
    expect(callsAfterCompletion).toBeGreaterThanOrEqual(3)

    jest.advanceTimersByTime(16)
    expect(subscriber).toHaveBeenCalledTimes(callsAfterCompletion)
  })

  it('publishes abort immediately and cancels pending streaming publish', async () => {
    const service = new AgentSessionService()
    const subscriber = jest.fn()
    service.subscribe('conv-abort-publish', subscriber, { emitCurrent: false })

    const userMessage = makeUserMessage('u1', 'hello')
    const runPromise = service.run({
      conversationId: 'conv-abort-publish',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-abort-publish', [userMessage]),
    })
    const runtime = runtimeInstances[0]
    const firstAssistantMessage = makeStreamingAssistantMessage('a') as Extract<
      ChatMessage,
      { role: 'assistant' }
    >

    runtime.emitSnapshot([userMessage, firstAssistantMessage])
    const secondAssistantMessage = { ...firstAssistantMessage, content: 'ab' }
    runtime.emitSnapshot([userMessage, secondAssistantMessage])
    expect(subscriber).toHaveBeenCalledTimes(2)

    expect(service.abortConversation('conv-abort-publish')).toBe(true)
    expect(subscriber).toHaveBeenCalledTimes(3)
    expect(subscriber.mock.calls.at(-1)?.[0]).toMatchObject({
      status: 'aborted',
    })

    jest.advanceTimersByTime(16)
    expect(subscriber).toHaveBeenCalledTimes(3)

    runtime.resolveRun()
    await runPromise
  })
})

const makeUserMessage = (id: string, text: string): ChatUserMessage => ({
  role: 'user',
  id,
  content: null,
  promptContent: text,
  mentionables: [],
})

const buildBaseRunInput = (
  conversationId: string,
  messages: ChatMessage[],
): AgentRuntimeRunInput =>
  ({
    runKind: CHAT_RUN,
    conversationId,
    messages,
  }) as unknown as AgentRuntimeRunInput

const makeToolMessage = (
  status:
    | ToolCallResponseStatus.PendingApproval
    | ToolCallResponseStatus.Running
    | ToolCallResponseStatus.AwaitingUserInput,
  toolCallId = 'tool-call-1',
): ChatMessage => ({
  role: 'tool',
  id: 'tool-1',
  toolCalls: [
    {
      request: { id: toolCallId, name: 'local:fs_read' },
      response: { status },
    },
  ],
})

const makeRunningTerminalResultMessage = (): ChatMessage => ({
  role: 'terminal_command_result',
  id: 'terminal-result-1',
  taskId: 'term-1',
  source: {
    type: 'llm_tool_call',
    toolCallId: 'terminal-call-1',
    assistantMessageId: 'assistant-1',
  },
  title: 'npm run dev',
  status: 'running',
  exitCode: null,
  stdout: '',
  stderr: '',
  durationMs: 1000,
  delegateAssistantMessageId: 'assistant-1',
  delegateToolCallId: 'terminal-call-1',
})

const makeCompletedSubagentResultMessage = (): ChatMessage => ({
  role: 'subagent_result',
  id: 'subagent-result-1',
  taskId: 'sub-1',
  source: {
    type: 'llm_tool_call',
    toolCallId: 'subagent-call-1',
    assistantMessageId: 'assistant-1',
  },
  title: 'Investigate issue',
  status: 'completed',
  content: 'done',
  durationMs: 1000,
  toolUseCount: 0,
  delegateAssistantMessageId: 'assistant-1',
  delegateToolCallId: 'subagent-call-1',
})

const makeFailedSubagentTaskRecord = (): SubagentTaskRecord => {
  const transcript: ChatMessage[] = [
    {
      role: 'assistant',
      id: 'subagent-assistant-1',
      content: 'partial investigation before failure',
    },
  ]

  return {
    taskId: 'sub_failed_transcript_fallback',
    conversationId: 'conv-subagent-failed',
    source: {
      type: 'llm_tool_call',
      toolCallId: 'subagent-call-failed',
      assistantMessageId: 'assistant-1',
    },
    title: 'Investigate failure',
    status: 'failed',
    createdAt: 1,
    completedAt: 2,
    prompt: 'Investigate failure',
    activityLog: '[error] failed',
    abortController: new AbortController(),
    result: {
      taskId: 'sub_failed_transcript_fallback',
      status: 'failed',
      content: 'failed',
      activityLog: '[error] failed',
      durationMs: 1,
      toolUseCount: 0,
      prompt: 'Investigate failure',
      modelName: 'test-model',
      transcript,
    },
  }
}

describe('AgentSessionService dropConversation', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  })

  it('drops in-memory conversation state without persisting a deleted empty state', () => {
    const persistConversationMessages = jest.fn().mockResolvedValue(undefined)
    const service = new AgentSessionService({ persistConversationMessages })
    const internals = getAgentServiceInternals(service)
    const subscriber = jest.fn()
    const stateFeedSubscriber = jest.fn()
    const foregroundAbort = jest.fn()

    service.subscribe('conv-drop', subscriber, { emitCurrent: false })
    service.subscribeToConversationStates(stateFeedSubscriber, {
      emitCurrent: false,
    })
    service.replaceConversationMessages('conv-drop', [
      makeUserMessage('u1', 'hi'),
    ])
    service.registerForegroundToolAborter({
      conversationId: 'conv-drop',
      toolCallId: 'tool-call-1',
      abort: foregroundAbort,
    })

    internals.pendingBackgroundTaskResults.set('conv-drop', [])
    internals.pendingUserMessagesByKey.set('conv-drop::default', [
      makeUserMessage('queued-1', 'queued'),
    ])
    internals.continuationScheduledByKey.add('conv-drop::default')

    service.dropConversation('conv-drop')
    service.dropConversation('conv-drop')

    expect(foregroundAbort).toHaveBeenCalledTimes(1)
    expect(subscriber.mock.calls.at(-1)?.[0]).toMatchObject({
      conversationId: 'conv-drop',
      status: 'aborted',
      messages: [],
    })
    expect(stateFeedSubscriber.mock.calls.at(-1)?.[0]).toMatchObject({
      conversationId: 'conv-drop',
      status: 'aborted',
      messages: [],
    })
    expect(internals.conversationEntries.has('conv-drop')).toBe(false)
    expect(internals.persistTimers.has('conv-drop')).toBe(false)
    expect(internals.pendingBackgroundTaskResults.has('conv-drop')).toBe(false)
    expect(internals.pendingUserMessagesByKey.has('conv-drop::default')).toBe(
      false,
    )
    expect(internals.continuationScheduledByKey.has('conv-drop::default')).toBe(
      false,
    )
    expect(
      internals.foregroundToolAbortersByConversation.has('conv-drop'),
    ).toBe(false)

    jest.runOnlyPendingTimers()
    expect(persistConversationMessages).not.toHaveBeenCalled()
  })

  it('does not let stale reads, subscriptions, or writes recreate a dropped conversation', async () => {
    const persistConversationMessages = jest.fn().mockResolvedValue(undefined)
    const service = new AgentSessionService({ persistConversationMessages })
    const internals = getAgentServiceInternals(service)

    service.replaceConversationMessages('conv-no-revive', [
      makeUserMessage('u1', 'hi'),
    ])
    service.dropConversation('conv-no-revive')

    expect(service.getState('conv-no-revive')).toMatchObject({
      conversationId: 'conv-no-revive',
      status: 'aborted',
      messages: [],
    })
    expect(internals.conversationEntries.has('conv-no-revive')).toBe(false)

    const subscriber = jest.fn()
    service.subscribe('conv-no-revive', subscriber)
    expect(subscriber).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-no-revive',
        status: 'aborted',
        messages: [],
      }),
    )
    expect(internals.conversationEntries.has('conv-no-revive')).toBe(false)

    expect(service.getConversationRunSummary('conv-no-revive')).toMatchObject({
      conversationId: 'conv-no-revive',
      status: 'aborted',
      isActive: false,
    })
    expect(internals.conversationEntries.has('conv-no-revive')).toBe(false)

    service.replaceConversationMessages('conv-no-revive', [
      makeUserMessage('u2', 'revive'),
    ])
    await service.run({
      conversationId: 'conv-no-revive',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-no-revive', [
        makeUserMessage('u3', 'run'),
      ]),
    })

    expect(runtimeInstances).toHaveLength(0)
    expect(internals.conversationEntries.has('conv-no-revive')).toBe(false)
    jest.runOnlyPendingTimers()
    expect(persistConversationMessages).not.toHaveBeenCalled()
  })

  it('does not create a conversation entry when checking an unknown running state', () => {
    const service = new AgentSessionService()
    const internals = getAgentServiceInternals(service)

    expect(service.isRunning('conv-never-created')).toBe(false)
    expect(internals.conversationEntries.has('conv-never-created')).toBe(false)
  })

  it('does not recreate a dropped conversation when an aborted run settles', async () => {
    const persistConversationMessages = jest.fn().mockResolvedValue(undefined)
    const abortToolCall = jest.fn()
    const service = new AgentSessionService({ persistConversationMessages })
    const internals = getAgentServiceInternals(service)
    const userMessage = makeUserMessage('u1', 'run')
    const runPromise = service.run({
      conversationId: 'conv-running-drop',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-running-drop',
        messages: [userMessage],
        mcpManager: { abortToolCall },
      } as unknown as AgentRuntimeRunInput,
    })
    const runtime = runtimeInstances[0]

    runtime.emitSnapshot([
      userMessage,
      makeToolMessage(ToolCallResponseStatus.Running, 'tool-call-running'),
    ])
    expect(
      service.enqueueUserMessage(
        'conv-running-drop',
        makeUserMessage('queued-1', 'queued'),
      ),
    ).toBe('enqueued')

    service.dropConversation('conv-running-drop')

    expect(runtime.abort).toHaveBeenCalledTimes(1)
    expect(abortToolCall).toHaveBeenCalledWith('tool-call-running')
    expect(internals.conversationEntries.has('conv-running-drop')).toBe(false)
    expect(internals.runEntriesByKey.has('conv-running-drop::default')).toBe(
      false,
    )
    expect(
      internals.pendingUserMessagesByKey.has('conv-running-drop::default'),
    ).toBe(false)

    runtime.resolveRun()
    await runPromise

    expect(internals.conversationEntries.has('conv-running-drop')).toBe(false)
    expect(internals.runEntriesByKey.has('conv-running-drop::default')).toBe(
      false,
    )
    jest.runOnlyPendingTimers()
    expect(persistConversationMessages).not.toHaveBeenCalled()
  })

  it('ignores background subagent completions after a conversation was dropped', () => {
    const service = new AgentSessionService()
    const internals = getAgentServiceInternals(service)
    const record = {
      ...makeFailedSubagentTaskRecord(),
      conversationId: 'conv-background-drop',
    }
    subagentTaskRegistry.register(record)
    service.startBackgroundTaskResultListener()

    try {
      service.dropConversation(record.conversationId)
      backgroundTaskCompletionBus.pushCompleted({
        kind: 'subagent',
        taskId: record.taskId,
        conversationId: record.conversationId,
        record,
      })

      expect(internals.conversationEntries.has(record.conversationId)).toBe(
        false,
      )
      expect(
        subagentTaskRegistry.get(record.taskId)?.result?.transcript,
      ).toBeUndefined()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })
})

describe('AgentSessionService conversation persistence flush', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  })

  it('persists the latest conversation state before returning', async () => {
    const persistConversationMessages = jest.fn().mockResolvedValue(undefined)
    const service = new AgentSessionService({ persistConversationMessages })
    const message = makeUserMessage('u-flush', 'persist me')

    service.replaceConversationMessages('conv-flush', [message], [], {
      persistState: true,
    })
    await service.flushConversationPersistence('conv-flush')

    expect(persistConversationMessages).toHaveBeenCalledTimes(1)
    expect(persistConversationMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-flush',
        messages: [message],
      }),
    )
    jest.runOnlyPendingTimers()
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)
  })
})

describe('AgentSessionService conversation persistence cadence', () => {
  const makeStreamingAssistantMessage = (
    content: string,
  ): Extract<ChatMessage, { role: 'assistant' }> => ({
    role: 'assistant',
    id: 'assistant-streaming',
    content,
    metadata: { generationState: 'streaming' },
  })

  beforeEach(() => {
    runtimeInstances.length = 0
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  })

  // Persistence is enqueued on a promise chain, so a fired timer only reaches
  // the persist callback on the next microtask.
  const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms)
    await Promise.resolve()
    await Promise.resolve()
  }

  // Mirrors the real submit path: the user message is committed to the
  // conversation first, then the run starts.
  const startRun = async (conversationId: string) => {
    const persistConversationMessages = jest.fn().mockResolvedValue(undefined)
    const service = new AgentSessionService({ persistConversationMessages })
    const userMessage = makeUserMessage('u1', 'hello')

    service.replaceConversationMessages(conversationId, [userMessage], [], {
      persistState: true,
    })
    // The user's own message is a commit point: it reaches disk without
    // waiting for the in-run interval.
    await advance(1)
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    const runPromise = service.run({
      conversationId,
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput(conversationId, [userMessage]),
    })
    return {
      service,
      persistConversationMessages,
      runPromise,
      runtime: runtimeInstances[0],
      userMessage,
    }
  }

  it('does not write streaming display deltas to disk', async () => {
    const { persistConversationMessages, runtime, runPromise, userMessage } =
      await startRun('conv-persist-stream')

    const first = makeStreamingAssistantMessage('a')
    runtime.emitSnapshot([userMessage, first])
    // The assistant message appearing is a structural change, but it lands
    // inside the interval opened by the user message write above.
    await advance(1)
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    for (const content of ['ab', 'abc', 'abcd']) {
      runtime.emitSnapshot([userMessage, { ...first, content }])
      await advance(16)
    }
    // Frame-cadence publishes happened, disk writes did not.
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    runtime.resolveRun()
    await runPromise
  })

  it('coalesces in-run structural events to one write per interval', async () => {
    const { persistConversationMessages, runtime, runPromise, userMessage } =
      await startRun('conv-persist-events')

    // A burst of structural events (tool requests / results / boundaries)
    // arriving right after the run started must not each trigger a write.
    for (let index = 0; index < 10; index += 1) {
      runtime.emitSnapshot([
        userMessage,
        makeStreamingAssistantMessage(`chunk-${index}`),
        makeToolMessage(ToolCallResponseStatus.Running, `call-${index}`),
      ])
      await advance(1_000)
    }

    // 10 seconds of events, still inside the first interval.
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    await advance(5_000)
    expect(persistConversationMessages).toHaveBeenCalledTimes(2)

    runtime.resolveRun()
    await runPromise
  })

  it('writes immediately once the run settles', async () => {
    const { persistConversationMessages, runtime, runPromise, userMessage } =
      await startRun('conv-persist-settle')

    runtime.emitSnapshot([userMessage, makeStreamingAssistantMessage('a')])
    await advance(1_000)
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    runtime.resolveRun()
    await runPromise
    await advance(1)

    expect(persistConversationMessages).toHaveBeenCalledTimes(2)
  })

  it('flushes a pending in-run write on unload', async () => {
    const {
      service,
      persistConversationMessages,
      runtime,
      runPromise,
      userMessage,
    } = await startRun('conv-persist-unload')

    runtime.emitSnapshot([
      userMessage,
      makeStreamingAssistantMessage('a'),
      makeToolMessage(ToolCallResponseStatus.Running),
    ])
    await advance(1_000)
    expect(persistConversationMessages).toHaveBeenCalledTimes(1)

    service.flushAllConversationPersistence()
    await advance(0)
    expect(persistConversationMessages).toHaveBeenCalledTimes(2)

    runtime.resolveRun()
    await runPromise
  })

  it('flushes a streaming run that has no pending write left', async () => {
    const {
      service,
      persistConversationMessages,
      runtime,
      runPromise,
      userMessage,
    } = await startRun('conv-persist-unload-stream')

    const first = makeStreamingAssistantMessage('a')
    runtime.emitSnapshot([userMessage, first])
    // Let the coalesced write for the assistant message land, so the only
    // unwritten state left is streamed text — which schedules nothing.
    await advance(RUNNING_PERSIST_MIN_INTERVAL_MS)
    expect(persistConversationMessages).toHaveBeenCalledTimes(2)

    runtime.emitSnapshot([userMessage, { ...first, content: 'ab' }])
    await advance(16)
    expect(persistConversationMessages).toHaveBeenCalledTimes(2)

    service.flushAllConversationPersistence()
    await advance(0)
    expect(persistConversationMessages).toHaveBeenCalledTimes(3)
    // The flushed payload carries the text that was only ever streamed.
    expect(
      persistConversationMessages.mock.calls.at(-1)?.[0].messages.at(-1),
    ).toMatchObject({ role: 'assistant', content: 'ab' })

    runtime.resolveRun()
    await runPromise
  })
})

describe('AgentSessionService main activity summary', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  it('marks a live runtime as active, abortable, and queueable', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-live',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-live', [makeUserMessage('u1', 'hello')]),
    })

    expect(service.getConversationRunSummary('conv-live')).toMatchObject({
      isRunning: true,
      isActive: true,
      isAbortable: true,
      isQueueable: true,
      isWaitingApproval: false,
      isWaitingUserInput: false,
    })

    runtimeInstances[0].resolveRun()
    await runPromise
  })

  it('marks pending approval and awaiting user input as active but not queueable', () => {
    const service = new AgentSessionService()

    service.replaceConversationMessages('conv-pending', [
      makeUserMessage('u1', 'hi'),
      makeToolMessage(ToolCallResponseStatus.PendingApproval),
    ])
    expect(service.getConversationRunSummary('conv-pending')).toMatchObject({
      isActive: true,
      isAbortable: true,
      isQueueable: false,
      isWaitingApproval: true,
      isWaitingUserInput: false,
    })

    service.replaceConversationMessages('conv-awaiting', [
      makeUserMessage('u1', 'hi'),
      makeToolMessage(ToolCallResponseStatus.AwaitingUserInput),
    ])
    expect(service.getConversationRunSummary('conv-awaiting')).toMatchObject({
      isActive: true,
      isAbortable: true,
      isQueueable: false,
      isWaitingApproval: true,
      isWaitingUserInput: true,
    })
  })

  it('marks foreground running tool calls as active without treating background results as active', () => {
    const service = new AgentSessionService()

    service.replaceConversationMessages('conv-tool', [
      makeUserMessage('u1', 'hi'),
      makeToolMessage(ToolCallResponseStatus.Running),
    ])
    expect(service.getConversationRunSummary('conv-tool')).toMatchObject({
      isRunning: false,
      isActive: true,
      isAbortable: true,
      isQueueable: false,
    })

    service.replaceConversationMessages('conv-background', [
      makeUserMessage('u1', 'hi'),
      makeRunningTerminalResultMessage(),
      makeCompletedSubagentResultMessage(),
    ])
    expect(service.getConversationRunSummary('conv-background')).toMatchObject({
      isRunning: false,
      isActive: false,
      isAbortable: false,
      isQueueable: false,
    })
  })

  it('aborts foreground tool calls without an active runtime and leaves background results untouched', () => {
    const service = new AgentSessionService()
    service.replaceConversationMessages('conv-stop-tool', [
      makeUserMessage('u1', 'hi'),
      makeToolMessage(ToolCallResponseStatus.Running),
    ])

    expect(service.abortConversationMainActivity('conv-stop-tool')).toBe(true)
    const stoppedTool = service
      .getState('conv-stop-tool')
      .messages.find((message) => message.role === 'tool')
    expect(stoppedTool).toMatchObject({
      role: 'tool',
      toolCalls: [{ response: { status: ToolCallResponseStatus.Aborted } }],
    })

    service.replaceConversationMessages('conv-stop-background', [
      makeUserMessage('u1', 'hi'),
      makeRunningTerminalResultMessage(),
    ])
    expect(service.abortConversationMainActivity('conv-stop-background')).toBe(
      false,
    )
    expect(service.getState('conv-stop-background').messages[1]).toMatchObject({
      role: 'terminal_command_result',
      status: 'running',
    })
  })

  it('calls the registered foreground aborter when stopping main activity', () => {
    const service = new AgentSessionService()
    const abort = jest.fn()
    service.replaceConversationMessages('conv-tracker', [
      makeUserMessage('u1', 'hi'),
      makeToolMessage(ToolCallResponseStatus.Running, 'tracked-call'),
    ])
    const unregister = service.registerForegroundToolAborter({
      conversationId: 'conv-tracker',
      toolCallId: 'tracked-call',
      abort,
    })

    expect(service.abortConversationMainActivity('conv-tracker')).toBe(true)
    expect(abort).toHaveBeenCalledTimes(1)
    unregister()
  })
})

describe('AgentSessionService background subagent results', () => {
  it("carries a failed run's transcript into the parent before compacting the registry record", () => {
    const service = new AgentSessionService()
    const record = makeFailedSubagentTaskRecord()
    subagentTaskRegistry.register(record)
    service.startBackgroundTaskResultListener()

    try {
      backgroundTaskCompletionBus.pushCompleted({
        kind: 'subagent',
        taskId: record.taskId,
        conversationId: record.conversationId,
        record,
      })

      const subagentResult = service
        .getState(record.conversationId)
        .messages.find((message) => message.role === 'subagent_result')
      expect(subagentResult).toMatchObject({
        role: 'subagent_result',
        taskId: record.taskId,
        transcript: record.result?.transcript,
      })
      expect(
        subagentTaskRegistry.get(record.taskId)?.result?.transcript,
      ).toBeUndefined()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })
})

const waitForRuntimeCount = async (count: number): Promise<void> => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (runtimeInstances.length >= count) {
      return
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  throw new Error(`Expected ${count} runtime instances`)
}

const makeAssistantToolMessages = ({
  userMessage,
  responseStatus,
  toolName = 'server__tool',
  requestMetadata,
}: {
  userMessage: ChatUserMessage
  responseStatus:
    | ToolCallResponseStatus.PendingApproval
    | ToolCallResponseStatus.AwaitingUserInput
  toolName?: string
  requestMetadata?: {
    approvalPolicy?: 'auto' | 'always-require-user'
    executionConstraints?: { bashReadOnly?: boolean }
  }
}): ChatMessage[] => {
  const request = {
    id: 'call-1',
    name: toolName,
    arguments: {
      kind: 'complete' as const,
      value: {},
    },
    ...(requestMetadata ? { metadata: requestMetadata } : {}),
  }
  return [
    userMessage,
    {
      role: 'assistant',
      id: 'assistant-1',
      content: '',
      metadata: {
        generationState: 'completed',
      },
      toolCallRequests: [request],
    },
    {
      role: 'tool',
      id: 'tool-1',
      toolCalls: [
        {
          request,
          response: {
            status: responseStatus,
          },
        },
      ],
    },
  ]
}

describe('AgentSessionService background results carry the turn on', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  const pushSubagentResult = (conversationId: string, taskId: string) => {
    const record = { ...makeFailedSubagentTaskRecord(), conversationId, taskId }
    subagentTaskRegistry.register(record)
    backgroundTaskCompletionBus.pushCompleted({
      kind: 'subagent',
      taskId,
      conversationId,
      record,
    })
  }

  const startTurn = (service: AgentSessionService, conversationId: string) =>
    service.run({
      conversationId,
      loopConfig: { maxAutoIterations: 100 },
      input: buildBaseRunInput(conversationId, [makeUserMessage('u1', 'hi')]),
    })

  it('continues the turn itself, within the same turn, when a result arrives after the run settled', async () => {
    const service = new AgentSessionService()
    service.startBackgroundTaskResultListener()
    try {
      const runPromise = startTurn(service, 'conv-bg-idle')
      runtimeInstances[0].resolveRun()
      await runPromise

      const published: AgentConversationState[] = []
      service.subscribe('conv-bg-idle', (state) => published.push(state), {
        emitCurrent: false,
      })
      pushSubagentResult('conv-bg-idle', 'task-bg-idle')

      expect(runtimeInstances).toHaveLength(2)
      const input = runtimeInstances[1].getRunInput()
      // History carries on from the result; the replies belong to u1's turn.
      expect(input?.messages.at(-1)).toMatchObject({ role: 'subagent_result' })
      expect(input?.sourceUserMessageId).toBe('u1')
      // No settled frame between the result arriving and the turn going on.
      expect(published.length).toBeGreaterThan(0)
      expect(
        published.every(
          (state) => buildAgentConversationRunSummary(state).isActive,
        ),
      ).toBe(true)

      runtimeInstances[1].resolveRun()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })

  it('carries the turn on with results that arrived while it ran, as the run settles', async () => {
    const service = new AgentSessionService()
    service.startBackgroundTaskResultListener()
    try {
      const runPromise = startTurn(service, 'conv-bg-running')
      pushSubagentResult('conv-bg-running', 'task-bg-running')
      expect(runtimeInstances).toHaveLength(1)

      runtimeInstances[0].resolveRun()
      await runPromise

      expect(runtimeInstances).toHaveLength(2)
      expect(runtimeInstances[1].getRunInput()?.messages.at(-1)).toMatchObject({
        role: 'subagent_result',
      })
      expect(
        service.getConversationRunSummary('conv-bg-running').isActive,
      ).toBe(true)

      runtimeInstances[1].resolveRun()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })

  it("wakes the turn under the conversation's trust as it is now, not as the turn started", async () => {
    const service = new AgentSessionService()
    service.startBackgroundTaskResultListener()
    try {
      let yolo = true
      const runPromise = service.run({
        conversationId: 'conv-bg-trust',
        loopConfig: { maxAutoIterations: 100 },
        input: {
          ...buildBaseRunInput('conv-bg-trust', [makeUserMessage('u1', 'hi')]),
          isToolApprovalBypassed: () => yolo,
        },
      })
      runtimeInstances[0].resolveRun()
      await runPromise

      // The user turns YOLO off after the turn settled; a background result
      // then wakes it.
      yolo = false
      pushSubagentResult('conv-bg-trust', 'task-bg-trust')

      expect(runtimeInstances).toHaveLength(2)
      expect(
        runtimeInstances[1].getRunInput()?.isToolApprovalBypassed?.(),
      ).toBe(false)

      runtimeInstances[1].resolveRun()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })

  it('still wakes the agent with a result that arrives after the user stopped the run', async () => {
    const service = new AgentSessionService()
    service.startBackgroundTaskResultListener()
    try {
      const runPromise = startTurn(service, 'conv-bg-stopped')
      service.abortConversation('conv-bg-stopped')
      const abortError = new Error('aborted')
      abortError.name = 'AbortError'
      runtimeInstances[0].rejectRun(abortError)
      await runPromise

      pushSubagentResult('conv-bg-stopped', 'task-bg-stopped')

      expect(runtimeInstances).toHaveLength(2)
      const input = runtimeInstances[1].getRunInput()
      expect(input?.messages.at(-1)).toMatchObject({ role: 'subagent_result' })
      // The stopped run's abort signal does not carry over and stop it at once.
      expect(input?.abortSignal).toBeUndefined()

      runtimeInstances[1].resolveRun()
    } finally {
      service.stopBackgroundTaskResultListener()
    }
  })
})

describe('AgentSessionService continuation input', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  it('drops stale requestMessages when continuing after approved tool calls', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'dispatch once')
    const staleRequestMessages = [userMessage]
    const callTool = jest.fn().mockResolvedValue({
      status: ToolCallResponseStatus.Success,
      data: {
        type: 'text',
        text: 'accepted',
      },
    })

    const runPromise = service.run({
      conversationId: 'conv-approve-cont',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-approve-cont',
        messages: [userMessage],
        requestMessages: staleRequestMessages,
        model: {
          id: 'model-1',
        },
        mcpManager: {
          callTool,
        },
      } as unknown as AgentRuntimeRunInput,
    })
    const firstRuntime = runtimeInstances[0]
    firstRuntime.emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.PendingApproval,
      }),
    )

    const approvePromise = service.approveToolCall({
      conversationId: 'conv-approve-cont',
      toolCallId: 'call-1',
    })

    await waitForRuntimeCount(2)
    const continuationInput = runtimeInstances[1].getRunInput()
    expect(continuationInput?.requestMessages).toBeUndefined()
    expect(continuationInput?.messages).not.toEqual(staleRequestMessages)

    const toolMessage = continuationInput?.messages.find(
      (message) => message.role === 'tool',
    )
    if (!toolMessage || toolMessage.role !== 'tool') {
      throw new Error('expected continued tool message')
    }
    expect(toolMessage.toolCalls[0].response).toMatchObject({
      status: ToolCallResponseStatus.Success,
      data: {
        text: 'accepted',
      },
    })

    runtimeInstances[1].resolveRun()
    expect(await approvePromise).toBe(true)
    firstRuntime.resolveRun()
    await runPromise
  })

  it('approveToolCall passes the persisted executionConstraints.bashReadOnly to mcpManager.callTool', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'dispatch once')
    const callTool = jest.fn().mockResolvedValue({
      status: ToolCallResponseStatus.Success,
      data: { type: 'text', text: 'ok' },
    })

    const runPromise = service.run({
      conversationId: 'conv-approve-bashro',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-approve-bashro',
        messages: [userMessage],
        model: { id: 'model-1' },
        mcpManager: { callTool },
      } as unknown as AgentRuntimeRunInput,
    })
    const firstRuntime = runtimeInstances[0]
    firstRuntime.emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.PendingApproval,
        toolName: 'yolo_local__bash',
        requestMetadata: { executionConstraints: { bashReadOnly: true } },
      }),
    )

    const approvePromise = service.approveToolCall({
      conversationId: 'conv-approve-bashro',
      toolCallId: 'call-1',
    })

    await waitForRuntimeCount(2)
    expect(callTool).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'yolo_local__bash', bashReadOnly: true }),
    )

    runtimeInstances[1].resolveRun()
    expect(await approvePromise).toBe(true)
    firstRuntime.resolveRun()
    await runPromise
  })

  it('approveToolCall ignores allowForConversation when the persisted approvalPolicy is always-require-user', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'dispatch once')
    const allowToolForConversation = jest.fn()
    const callTool = jest.fn().mockResolvedValue({
      status: ToolCallResponseStatus.Success,
      data: { type: 'text', text: 'ok' },
    })
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    const runPromise = service.run({
      conversationId: 'conv-approve-locked',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-approve-locked',
        messages: [userMessage],
        model: { id: 'model-1' },
        mcpManager: { callTool, allowToolForConversation },
      } as unknown as AgentRuntimeRunInput,
    })
    const firstRuntime = runtimeInstances[0]
    firstRuntime.emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.PendingApproval,
        toolName: 'module-mode-learning-chat__start_course_generation',
        requestMetadata: { approvalPolicy: 'always-require-user' },
      }),
    )

    const approvePromise = service.approveToolCall({
      conversationId: 'conv-approve-locked',
      toolCallId: 'call-1',
      allowForConversation: true,
    })

    await waitForRuntimeCount(2)
    expect(allowToolForConversation).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()

    runtimeInstances[1].resolveRun()
    expect(await approvePromise).toBe(true)
    firstRuntime.resolveRun()
    await runPromise
    warnSpy.mockRestore()
  })

  it('drops stale requestMessages when continuing after answered user questions', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'ask then continue')
    const staleRequestMessages = [userMessage]

    const runPromise = service.run({
      conversationId: 'conv-answer-cont',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-answer-cont',
        messages: [userMessage],
        requestMessages: staleRequestMessages,
      } as unknown as AgentRuntimeRunInput,
    })
    const firstRuntime = runtimeInstances[0]
    firstRuntime.emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.AwaitingUserInput,
        toolName: 'yolo_local__ask_user_question',
      }),
    )

    const answerPromise = service.answerUserQuestion({
      conversationId: 'conv-answer-cont',
      toolCallId: 'call-1',
      payload: {
        type: 'user_answers',
        answers: [],
      },
    })

    await waitForRuntimeCount(2)
    const continuationInput = runtimeInstances[1].getRunInput()
    expect(continuationInput?.requestMessages).toBeUndefined()
    expect(continuationInput?.messages).not.toEqual(staleRequestMessages)

    const toolMessage = continuationInput?.messages.find(
      (message) => message.role === 'tool',
    )
    if (!toolMessage || toolMessage.role !== 'tool') {
      throw new Error('expected continued tool message')
    }
    expect(toolMessage.toolCalls[0].response.status).toBe(
      ToolCallResponseStatus.Success,
    )

    runtimeInstances[1].resolveRun()
    expect(await answerPromise).toEqual({ kind: 'continued' })
    firstRuntime.resolveRun()
    await runPromise
  })

  it('carries the turn on when the user answers after the run has settled', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'ask then continue')
    const conversationId = 'conv-answer-settled'
    const compaction: ChatConversationCompactionState = [
      {
        anchorMessageId: 'assistant-1',
        summary: 'compacted during the paused run',
        compactedAt: 1,
      },
    ]

    const runPromise = service.run({
      conversationId,
      loopConfig: { maxAutoIterations: 7 },
      input: {
        runKind: CHAT_RUN,
        conversationId,
        messages: [userMessage],
        model: { id: 'model-1' },
      } as unknown as AgentRuntimeRunInput,
    })
    runtimeInstances[0].emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.AwaitingUserInput,
        toolName: 'yolo_local__ask_user_question',
      }),
      compaction,
    )
    // The real runtime ends its run when it pauses for the user.
    runtimeInstances[0].resolveRun()
    await runPromise

    const answerPromise = service.answerUserQuestion({
      conversationId,
      toolCallId: 'call-1',
      payload: { type: 'user_answers', answers: [] },
    })
    await waitForRuntimeCount(2)

    const continuationInput = runtimeInstances[1].getRunInput()
    expect(continuationInput?.model.id).toBe('model-1')
    expect(continuationInput?.compaction).toEqual(compaction)
    expect(continuationInput?.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCalls: [{ response: { status: ToolCallResponseStatus.Success } }],
    })

    runtimeInstances[1].resolveRun()
    expect(await answerPromise).toEqual({ kind: 'continued' })
  })

  it('hands a settled multi-model branch question back to the caller', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'ask on a branch')
    const conversationId = 'conv-answer-branch'

    const runPromise = service.run({
      conversationId,
      loopConfig: { maxAutoIterations: 7 },
      input: {
        runKind: CHAT_RUN,
        conversationId,
        branchId: 'u1:model-1',
        sourceUserMessageId: 'u1',
        messages: [userMessage],
        model: { id: 'model-1' },
      } as unknown as AgentRuntimeRunInput,
    })
    runtimeInstances[0].emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.AwaitingUserInput,
        toolName: 'yolo_local__ask_user_question',
      }),
    )
    runtimeInstances[0].resolveRun()
    await runPromise

    await expect(
      service.answerUserQuestion({
        conversationId,
        toolCallId: 'call-1',
        payload: { type: 'user_answers', answers: [] },
      }),
    ).resolves.toMatchObject({ kind: 'needs_recovery' })
    expect(runtimeInstances).toHaveLength(1)
  })
})

describe('AgentSessionService mid-run user message queue', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  it('returns idle when no run is active', () => {
    const service = new AgentSessionService()
    const result = service.enqueueUserMessage(
      'conv-idle',
      makeUserMessage('u1', 'hello'),
    )
    expect(result).toBe('idle')
    expect(service.peekPendingUserMessages('conv-idle')).toEqual([])
  })

  it('enqueues a message while a run is active', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-1',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-1', [makeUserMessage('u1', 'hello')]),
    })
    const runtime = runtimeInstances[0]

    const queued = makeUserMessage('u2', 'follow-up')
    const result = service.enqueueUserMessage('conv-1', queued)
    expect(result).toBe('enqueued')
    expect(service.peekPendingUserMessages('conv-1')).toEqual([queued])

    runtime.resolveRun()
    await runPromise
  })

  it('refuses enqueue when a tool call is pending approval', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-approval',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-approval', [makeUserMessage('u1', 'hi')]),
    })
    const runtime = runtimeInstances[0]

    runtime.emitSnapshot([
      {
        role: 'tool',
        id: 'tool-1',
        toolCalls: [
          {
            request: { id: 'call-1', name: 'local:fs_write' },
            response: { status: ToolCallResponseStatus.PendingApproval },
          },
        ],
      } as ChatMessage,
    ])

    const result = service.enqueueUserMessage(
      'conv-approval',
      makeUserMessage('u2', 'no go'),
    )
    expect(result).toBe('blocked_awaiting_approval')
    expect(service.peekPendingUserMessages('conv-approval')).toEqual([])

    runtime.resolveRun()
    await runPromise
  })

  it('drains the queue when the runtime hits an llm_request boundary', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-drain',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-drain', [makeUserMessage('u1', 'hi')]),
    })
    const runtime = runtimeInstances[0]

    const queued = makeUserMessage('u2', 'queued')
    expect(service.enqueueUserMessage('conv-drain', queued)).toBe('enqueued')

    const captured = runtime.getRunInput()
    expect(captured?.drainPendingUserMessages).toBeDefined()
    const drained = captured?.drainPendingUserMessages?.()
    expect(drained).toEqual({
      messages: [{ ...queued, deliveredMidTurn: true }],
      sourceUserMessageId: queued.id,
    })
    expect(service.peekPendingUserMessages('conv-drain')).toEqual([])

    runtime.resolveRun()
    await runPromise
  })

  it('preserves prior conversation history after a queued message is drained', async () => {
    const service = new AgentSessionService()
    const priorUser = makeUserMessage('u0', 'earlier question')
    const priorAssistant: ChatMessage = {
      role: 'assistant',
      id: 'a0',
      content: 'earlier answer',
      metadata: { generationState: 'completed' },
    }
    const currentUser = makeUserMessage('u1', 'current task')
    const runPromise = service.run({
      conversationId: 'conv-drain-history',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-drain-history', [
        priorUser,
        priorAssistant,
        currentUser,
      ]),
    })
    const runtime = runtimeInstances[0]
    const currentAssistant: ChatMessage = {
      role: 'assistant',
      id: 'a1',
      content: 'working',
      metadata: { generationState: 'completed' },
    }
    runtime.emitSnapshot([currentAssistant])

    const queued = makeUserMessage('u2', 'continue')
    expect(service.enqueueUserMessage('conv-drain-history', queued)).toBe(
      'enqueued',
    )
    expect(runtime.getRunInput()?.drainPendingUserMessages?.()).toMatchObject({
      messages: [{ ...queued, deliveredMidTurn: true }],
    })

    // NativeAgentRuntime publishes only its run-local tail here.
    runtime.emitSnapshot([currentAssistant, queued])

    expect(
      service
        .getState('conv-drain-history')
        .messages.map((message) => message.id),
    ).toEqual(['u0', 'a0', 'u1', 'a1', 'u2'])

    runtime.resolveRun()
    await runPromise
  })

  it('atomically removes a message while it is still queued', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-remove',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-remove', [makeUserMessage('u1', 'hi')]),
    })
    const runtime = runtimeInstances[0]
    const first = makeUserMessage('u2', 'first')
    const second = makeUserMessage('u3', 'second')

    expect(service.enqueueUserMessage('conv-remove', first)).toBe('enqueued')
    expect(service.enqueueUserMessage('conv-remove', second)).toBe('enqueued')

    expect(service.removePendingUserMessage('conv-remove', 'u2')).toEqual(first)
    expect(service.peekPendingUserMessages('conv-remove')).toEqual([second])
    expect(
      service.removePendingUserMessage('conv-remove', 'missing'),
    ).toBeNull()

    runtime.resolveRun()
    await runPromise
  })

  it('cannot remove a message after the runtime has drained it', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-remove-drained',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-remove-drained', [
        makeUserMessage('u1', 'hi'),
      ]),
    })
    const runtime = runtimeInstances[0]
    const queued = makeUserMessage('u2', 'queued')
    expect(service.enqueueUserMessage('conv-remove-drained', queued)).toBe(
      'enqueued',
    )

    runtime.getRunInput()?.drainPendingUserMessages?.()

    expect(
      service.removePendingUserMessage('conv-remove-drained', 'u2'),
    ).toBeNull()

    runtime.resolveRun()
    await runPromise
  })

  it('refuses enqueue for non-default branches', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-branch',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conv-branch',
        branchId: 'branch-x',
        sourceUserMessageId: 'u1',
        messages: [makeUserMessage('u1', 'hi')],
      } as unknown as AgentRuntimeRunInput,
    })
    const runtime = runtimeInstances[0]

    const result = service.enqueueUserMessage(
      'conv-branch',
      makeUserMessage('u2', 'follow up'),
      'branch-x',
    )
    expect(result).toBe('idle')

    runtime.resolveRun()
    await runPromise
  })

  it('clears the queue and emits an abort event when aborted', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-abort',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-abort', [makeUserMessage('u1', 'hi')]),
    })
    const runtime = runtimeInstances[0]

    const queued = makeUserMessage('u2', 'queued')
    expect(service.enqueueUserMessage('conv-abort', queued)).toBe('enqueued')

    const aborted: ChatUserMessage[] = []
    service.subscribeToAbortedQueuedMessages((_, messages) => {
      aborted.push(...messages)
    })

    expect(service.abortConversation('conv-abort')).toBe(true)
    expect(aborted).toEqual([queued])
    expect(service.peekPendingUserMessages('conv-abort')).toEqual([])

    runtime.resolveRun()
    await runPromise
  })

  it('starts a continuation run when the queue still has messages after run completion', async () => {
    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conv-cont',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: buildBaseRunInput('conv-cont', [makeUserMessage('u1', 'hi')]),
    })
    const firstRuntime = runtimeInstances[0]

    // Enqueue a follow-up message without draining (simulating a run that
    // finished — fast path or no llm_request boundary occurred after the
    // enqueue).
    const queued = makeUserMessage('u2', 'queued-followup')
    expect(service.enqueueUserMessage('conv-cont', queued)).toBe('enqueued')

    firstRuntime.resolveRun()
    await runPromise

    // Yield to the microtask + macrotask queue so the after-run continuation
    // microtask can fire and the new run can begin (its synchronous prelude
    // pushes a new runtime instance into `runtimeInstances`).
    await new Promise<void>((resolve) => setTimeout(resolve, 0))

    expect(runtimeInstances.length).toBe(2)
    const secondRuntime = runtimeInstances[1]
    const secondInput = secondRuntime.getRunInput()
    expect(secondInput?.drainPendingUserMessages).toBeDefined()
    // The queue is preserved for the new run's drain to pick up.
    expect(service.peekPendingUserMessages('conv-cont')).toEqual([queued])

    expect(secondInput?.drainPendingUserMessages?.()).toEqual({
      messages: [{ ...queued, deliveredMidTurn: true }],
      sourceUserMessageId: queued.id,
    })

    secondRuntime.resolveRun()
  })
})

describe('AgentSessionService subagent conversations', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  /**
   * A subagent runs as a headless conversation keyed by its task id. Its
   * approvals go through the ordinary flow, but "allow for this chat" and the
   * tool call itself are scoped to the parent conversation it names.
   */
  it("scopes a subagent conversation's approvals to its parent conversation", async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'child task')
    const allowToolForConversation = jest.fn()
    const callTool = jest.fn().mockResolvedValue({
      status: ToolCallResponseStatus.Success,
      data: { type: 'text', text: 'ok' },
    })

    const runPromise = service.run({
      conversationId: 'sub_task',
      loopConfig: { maxAutoIterations: 100 },
      persistState: false,
      activity: { kind: 'subagent', title: 'Child task' },
      input: {
        runKind: { kind: 'subagent', systemPrompt: 'sub' },
        conversationId: 'sub_task',
        toolApprovalConversationId: 'conv-parent',
        messages: [userMessage],
        model: { id: 'model-1' },
        mcpManager: { callTool, allowToolForConversation },
      } as unknown as AgentRuntimeRunInput,
    })
    const firstRuntime = runtimeInstances[0]
    firstRuntime.emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.PendingApproval,
        toolName: 'yolo_local__fs_edit',
      }),
    )

    const approvePromise = service.approveToolCall({
      conversationId: 'sub_task',
      toolCallId: 'call-1',
      allowForConversation: true,
    })

    await waitForRuntimeCount(2)
    expect(allowToolForConversation).toHaveBeenCalledWith(
      'yolo_local__fs_edit',
      'conv-parent',
      expect.anything(),
      expect.anything(),
    )
    expect(callTool).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'call-1', conversationId: 'conv-parent' }),
    )

    runtimeInstances[1].resolveRun()
    expect(await approvePromise).toBe(true)
    firstRuntime.resolveRun()
    await runPromise
  })

  it('rejects with the reason the caller gives', async () => {
    const service = new AgentSessionService()
    const userMessage = makeUserMessage('u1', 'child task')

    const runPromise = service.run({
      conversationId: 'sub_reject',
      loopConfig: { maxAutoIterations: 100 },
      persistState: false,
      input: {
        runKind: { kind: 'subagent', systemPrompt: 'sub' },
        conversationId: 'sub_reject',
        messages: [userMessage],
      } as unknown as AgentRuntimeRunInput,
    })
    runtimeInstances[0].emitSnapshot(
      makeAssistantToolMessages({
        userMessage,
        responseStatus: ToolCallResponseStatus.PendingApproval,
        toolName: 'yolo_local__fs_edit',
      }),
    )

    expect(
      service.rejectToolCall({
        conversationId: 'sub_reject',
        toolCallId: 'call-1',
        reason: 'Tool approval timed out.',
      }),
    ).toBe(true)
    const toolMessage = service
      .getState('sub_reject')
      .messages.find((message) => message.role === 'tool')
    if (!toolMessage || toolMessage.role !== 'tool') {
      throw new Error('expected a tool message')
    }
    expect(toolMessage.toolCalls[0].response).toEqual({
      status: ToolCallResponseStatus.Rejected,
      reason: 'Tool approval timed out.',
    })

    runtimeInstances[0].resolveRun()
    await runPromise
  })
})

/**
 * 修复前 `mergeVisibleMessages` 的等价重建：每次调用都在整段 `baseMessages`
 * 里重新定位锚点、整段切片，再对「前缀 + 响应」整体做一次折叠。折叠本身直接
 * 复用现在的 `mergeVisibleMessages`——前缀传空数组时它就退化成原实现里那唯一
 * 的一次整体折叠，所以这个 oracle 不需要复制任何折叠逻辑，也不会随实现漂移。
 */
const legacyMergeVisibleMessages = (
  previousVisibleMessages: ChatMessage[],
  baseMessages: ChatMessage[],
  anchorMessageId: string | undefined,
  responseMessages: ChatMessage[],
): ChatMessage[] => {
  const anchorIndex = anchorMessageId
    ? baseMessages.findIndex((message) => message.id === anchorMessageId)
    : -1
  const nextMessages =
    anchorIndex === -1
      ? responseMessages
      : [...baseMessages.slice(0, anchorIndex + 1), ...responseMessages]

  return mergeVisibleMessages(previousVisibleMessages, [], nextMessages)
}

const createUserHistoryMessage = (id: string): ChatUserMessage => ({
  role: 'user',
  id,
  content: null,
  promptContent: id,
  mentionables: [],
})

const createAssistantHistoryMessage = (
  id: string,
  content: string,
  generationState: 'streaming' | 'completed' | 'aborted' = 'completed',
): ChatMessage => ({
  role: 'assistant',
  id,
  content,
  metadata: { generationState },
})

const createToolHistoryMessage = (
  id: string,
  toolCallId: string,
  status: ToolCallResponseStatus,
): ChatMessage => ({
  role: 'tool',
  id,
  toolCalls: [
    {
      request: { id: toolCallId, name: 'local:fs_read' },
      response: { status } as never,
    },
  ],
})

describe('visible history prefix merging', () => {
  it('resolves the prefix up to and including the anchor', () => {
    const baseMessages = [
      createUserHistoryMessage('user-1'),
      createAssistantHistoryMessage('assistant-1', 'first answer'),
      createUserHistoryMessage('user-2'),
    ]

    expect(resolveVisibleHistoryPrefix(baseMessages, 'user-2')).toEqual(
      baseMessages,
    )
    expect(resolveVisibleHistoryPrefix(baseMessages, 'user-1')).toEqual([
      baseMessages[0],
    ])
    // 锚点不在历史里、或根本没有锚点时，可见历史完全交给运行时快照决定。
    expect(resolveVisibleHistoryPrefix(baseMessages, 'missing')).toEqual([])
    expect(resolveVisibleHistoryPrefix(baseMessages, undefined)).toEqual([])
  })

  it('matches the pre-fix merge result across a multi-chunk stream', () => {
    const baseMessages = [
      createUserHistoryMessage('user-1'),
      createAssistantHistoryMessage('assistant-1', 'first answer'),
      createToolHistoryMessage(
        'tool-history',
        'tool-call-history',
        ToolCallResponseStatus.Success,
      ),
      createUserHistoryMessage('user-2'),
    ]
    const anchorMessageId = 'user-2'
    const prefix = resolveVisibleHistoryPrefix(baseMessages, anchorMessageId)

    const snapshots: ChatMessage[][] = [
      [createAssistantHistoryMessage('assistant-2', 'a', 'streaming')],
      [createAssistantHistoryMessage('assistant-2', 'ab', 'streaming')],
      [createAssistantHistoryMessage('assistant-2', 'abc', 'streaming')],
      [
        createAssistantHistoryMessage('assistant-2', 'abc', 'completed'),
        createToolHistoryMessage(
          'tool-2',
          'tool-call-2',
          ToolCallResponseStatus.Running,
        ),
      ],
      [
        createAssistantHistoryMessage('assistant-2', 'abc', 'completed'),
        createToolHistoryMessage(
          'tool-2',
          'tool-call-2',
          ToolCallResponseStatus.Success,
        ),
        createAssistantHistoryMessage('assistant-3', 'done', 'streaming'),
      ],
    ]

    let current: ChatMessage[] = [...baseMessages]
    let legacy: ChatMessage[] = [...baseMessages]

    for (const snapshot of snapshots) {
      current = mergeVisibleMessages(current, prefix, snapshot)
      legacy = legacyMergeVisibleMessages(
        legacy,
        baseMessages,
        anchorMessageId,
        snapshot,
      )
      expect(current).toEqual(legacy)
    }

    // 结构共享不变式：前缀里的消息必须仍是原来那几个对象，而不是副本。
    baseMessages.forEach((message, index) => {
      expect(current[index]).toBe(message)
    })
    expect(current).not.toBe(baseMessages)
  })

  it('still folds an aborted turn back onto a late snapshot', () => {
    const baseMessages = [
      createUserHistoryMessage('user-1'),
      createUserHistoryMessage('user-2'),
    ]
    const anchorMessageId = 'user-2'
    const prefix = resolveVisibleHistoryPrefix(baseMessages, anchorMessageId)

    const runningSnapshot: ChatMessage[] = [
      createAssistantHistoryMessage('assistant-1', 'partial', 'streaming'),
      createToolHistoryMessage(
        'tool-1',
        'tool-call-1',
        ToolCallResponseStatus.Running,
      ),
    ]

    const merged = mergeVisibleMessages(baseMessages, prefix, runningSnapshot)
    expect(merged).toEqual(
      legacyMergeVisibleMessages(
        baseMessages,
        baseMessages,
        anchorMessageId,
        runningSnapshot,
      ),
    )

    // 用户中断：可见状态里这一轮被标记成 aborted。
    const abortedMessages: ChatMessage[] = [
      ...prefix,
      createAssistantHistoryMessage('assistant-1', 'partial', 'aborted'),
      createToolHistoryMessage(
        'tool-1',
        'tool-call-1',
        ToolCallResponseStatus.Aborted,
      ),
    ]

    // 中断之后仍有迟到的快照报 streaming / running，折叠必须把它按住。
    const afterAbort = mergeVisibleMessages(
      abortedMessages,
      prefix,
      runningSnapshot,
    )

    expect(afterAbort).toEqual(
      legacyMergeVisibleMessages(
        abortedMessages,
        baseMessages,
        anchorMessageId,
        runningSnapshot,
      ),
    )
    expect(afterAbort[2]).toMatchObject({
      role: 'assistant',
      metadata: { generationState: 'aborted' },
    })
    expect(afterAbort[3]).toMatchObject({
      role: 'tool',
      toolCalls: [{ response: { status: ToolCallResponseStatus.Aborted } }],
    })
  })

  it('falls back to the snapshot alone when the anchor is not in the history', () => {
    const baseMessages = [createUserHistoryMessage('user-1')]
    const snapshot = [
      createAssistantHistoryMessage('assistant-1', 'answer', 'streaming'),
    ]

    for (const anchorMessageId of [undefined, 'missing']) {
      const prefix = resolveVisibleHistoryPrefix(baseMessages, anchorMessageId)
      expect(mergeVisibleMessages(baseMessages, prefix, snapshot)).toEqual(
        legacyMergeVisibleMessages(
          baseMessages,
          baseMessages,
          anchorMessageId,
          snapshot,
        ),
      )
    }
  })
})

describe('AgentSessionService streaming merge cost', () => {
  beforeEach(() => {
    runtimeInstances.length = 0
  })

  it('stops rescanning the history prefix on every streaming chunk', async () => {
    let historyIdReads = 0
    const createCountedUserMessage = (id: string): ChatUserMessage => {
      const message: Record<string, unknown> = {
        role: 'user',
        content: null,
        promptContent: id,
        mentionables: [],
      }
      Object.defineProperty(message, 'id', {
        enumerable: true,
        get: () => {
          historyIdReads += 1
          return id
        },
      })
      return message as unknown as ChatUserMessage
    }

    const history: ChatMessage[] = Array.from({ length: 60 }, (_, index) =>
      index % 2 === 0
        ? createCountedUserMessage(`user-${index}`)
        : createAssistantHistoryMessage(
            `assistant-${index}`,
            `answer ${index}`,
          ),
    )
    history.push(createCountedUserMessage('user-anchor'))

    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conversation-merge-cost',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-merge-cost',
        messages: history,
      } as never,
    })

    const runtime = runtimeInstances[0]
    // 第一个快照是结构事件（消息数变了），照常整段发布一次。
    runtime.emitSnapshot([
      createAssistantHistoryMessage('assistant-answer', 'a', 'streaming'),
    ])

    const readsAfterFirstSnapshot = historyIdReads
    const chunkCount = 30
    for (let index = 2; index <= chunkCount + 1; index += 1) {
      runtime.emitSnapshot([
        createAssistantHistoryMessage(
          'assistant-answer',
          'a'.repeat(index),
          'streaming',
        ),
      ])
    }

    // 纯正文增量不再触碰历史前缀里的任何一条消息：修复前每个 chunk 都要为了
    // 定位锚点把整段历史重新扫一遍。
    expect(historyIdReads).toBe(readsAfterFirstSnapshot)

    const state = service.getState('conversation-merge-cost')
    expect(state.messages).toHaveLength(history.length + 1)
    expect(state.messages.at(-1)).toMatchObject({
      id: 'assistant-answer',
      content: 'a'.repeat(chunkCount + 1),
    })
    history.forEach((message, index) => {
      expect(state.messages[index]).toBe(message)
    })

    runtime.resolveRun()
    await runPromise
  })

  it('resolves a new prefix for the next run instead of reusing the old one', async () => {
    const firstUserMessage = createUserHistoryMessage('user-1')
    const service = new AgentSessionService()

    const firstRun = service.run({
      conversationId: 'conversation-merge-anchor',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-merge-anchor',
        messages: [firstUserMessage],
      } as never,
    })

    const firstRuntime = runtimeInstances[0]
    const firstAnswer = createAssistantHistoryMessage(
      'assistant-1',
      'first answer',
    )
    firstRuntime.emitSnapshot([firstAnswer])
    firstRuntime.resolveRun()
    await firstRun

    expect(service.getState('conversation-merge-anchor').messages).toEqual([
      firstUserMessage,
      firstAnswer,
    ])

    // 第二轮的锚点是新的用户消息，前缀必须跟着扩展到它为止。
    const secondUserMessage = createUserHistoryMessage('user-2')
    const secondRun = service.run({
      conversationId: 'conversation-merge-anchor',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-merge-anchor',
        messages: [firstUserMessage, firstAnswer, secondUserMessage],
      } as never,
    })

    const secondRuntime = runtimeInstances[1]
    const secondAnswer = createAssistantHistoryMessage(
      'assistant-2',
      'second answer',
    )
    secondRuntime.emitSnapshot([secondAnswer])

    expect(service.getState('conversation-merge-anchor').messages).toEqual([
      firstUserMessage,
      firstAnswer,
      secondUserMessage,
      secondAnswer,
    ])

    secondRuntime.resolveRun()
    await secondRun
  })

  it('keeps the full prefix after the runtime compacts mid-run', async () => {
    const history: ChatMessage[] = [
      createUserHistoryMessage('user-1'),
      createAssistantHistoryMessage('assistant-1', 'first answer'),
      createUserHistoryMessage('user-2'),
    ]

    const service = new AgentSessionService()
    const runPromise = service.run({
      conversationId: 'conversation-merge-compaction',
      loopConfig: {
        maxAutoIterations: 100,
      },
      input: {
        runKind: CHAT_RUN,
        conversationId: 'conversation-merge-compaction',
        messages: history,
      } as never,
    })

    const runtime = runtimeInstances[0]
    const compaction: ChatConversationCompactionState = [
      {
        anchorMessageId: 'assistant-1',
        summary: 'summary of the earlier turns',
        compactedAt: 1,
      },
    ]
    runtime.emitSnapshot(
      [createAssistantHistoryMessage('assistant-2', 'after compaction')],
      compaction,
    )

    const state = service.getState('conversation-merge-compaction')
    // 压缩只改变送给模型的上下文，可见历史前缀照旧完整保留。
    expect(state.messages).toEqual([
      ...history,
      createAssistantHistoryMessage('assistant-2', 'after compaction'),
    ])
    expect(state.compaction).toEqual(compaction)

    // 压缩之后继续流式输出，前缀仍然逐条引用相同——run 内缓存的前缀不会被
    // 压缩事件带偏。
    runtime.emitSnapshot(
      [
        createAssistantHistoryMessage(
          'assistant-2',
          'after compaction and more',
          'streaming',
        ),
      ],
      compaction,
    )
    const nextState = service.getState('conversation-merge-compaction')
    history.forEach((message, index) => {
      expect(nextState.messages[index]).toBe(message)
    })
    expect(nextState.messages).toHaveLength(history.length + 1)

    runtime.resolveRun()
    await runPromise
  })
})

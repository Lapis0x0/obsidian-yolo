const mockCompilePlainUserMessagePrompt = jest.fn(
  async ({
    prompt,
    mentionables,
    selectedSkills,
  }: {
    prompt: string
    mentionables: unknown[]
    selectedSkills?: unknown[]
  }) => ({
    promptContent: {
      prompt,
      mentionables,
      selectedSkills: selectedSkills ?? [],
    },
  }),
)

jest.mock('./chat-runtime-inputs', () => ({
  resolveWorkspaceScopeForRuntimeInput: jest.fn(() => null),
}))

jest.mock('./chat-runtime-profiles', () => ({
  resolveChatModeRuntime: jest.fn(() => ({
    loopConfig: {
      maxAutoIterations: 100,
    },
    allowedToolNames: ['server__search'],
    toolPreferences: undefined,
    yoloApplies: true,
  })),
}))

jest.mock('../llm/manager', () => ({
  getChatModelClient: jest.fn(() => ({
    providerClient: { id: 'provider-client' },
    model: {
      id: 'mock-model',
      providerId: 'mock-provider',
    },
  })),
}))

jest.mock('../skills/liteSkills', () => ({
  listLiteSkillEntries: jest.fn(async () => [
    {
      name: 'skill-creator',
      description: 'Create skills',
      mode: 'lazy',
      path: 'builtin://skills/skill-creator',
    },
  ]),
}))

jest.mock('../../utils/chat/requestContextBuilder', () => ({
  RequestContextBuilder: jest.fn().mockImplementation(() => ({
    compilePlainUserMessagePrompt: mockCompilePlainUserMessagePrompt,
  })),
}))

import { TFile, TFolder } from 'obsidian'
import type { App } from 'obsidian'

import type { YoloSettings } from '../../settings/schema/setting.types'
import type { ChatMessage, ChatUserMessage } from '../../types/chat'
import {
  ToolCallResponse,
  ToolCallResponseStatus,
} from '../../types/tool-call.types'
import { getChatModelClient } from '../llm/manager'
import type { InProcessToolServer } from '../mcp/inProcessToolServer'
import type { McpManager } from '../mcp/mcpManager'

import {
  AgentRunApi,
  buildAgentApiPrompt,
  conversationStateToEvents,
  mergeInProcessServerToolNames,
  narrowAllowedToolNames,
  resolveAgentApiRunInput,
} from './agent-api'
import type { YoloAgentRunRequest } from './agent-api'
import { AGENT_CAPABILITY_TOOL_NAMES } from './capability-profile'
import { resolveChatModeRuntime } from './chat-runtime-profiles'
import type { AgentConversationState, AgentSessionService } from './service'

describe('agent api helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('appends context blocks to the prompt in order', () => {
    expect(
      buildAgentApiPrompt({
        prompt: 'Analyze this',
        context: [
          {
            type: 'markdown',
            path: 'Notes/A.md',
            content: '# A',
          },
          {
            type: 'canvas',
            path: 'Boards/Flow.canvas',
            content: '{"nodes":[]}',
          },
          {
            type: 'text',
            content: 'Plain context',
          },
        ],
      }),
    ).toBe(
      [
        'Analyze this',
        'Markdown context: Notes/A.md\n\n```markdown\n# A\n```',
        'Canvas context: Boards/Flow.canvas\n\n```json\n{"nodes":[]}\n```',
        'Plain context',
      ].join('\n\n'),
    )
  })

  it('resolves file, folder, skill, and text contexts into a compiled user message', async () => {
    const file = Object.assign(new TFile(), {
      path: 'Daily/2026-05-29.md',
      extension: 'md',
    })
    const folder = Object.assign(new TFolder(), {
      path: 'Projects/YOLO',
      children: [],
    })
    const app = {
      vault: {
        getFileByPath: jest.fn((path: string) =>
          path === file.path ? file : null,
        ),
        getFolderByPath: jest.fn((path: string) =>
          path === folder.path ? folder : null,
        ),
      },
    } as unknown as import('obsidian').App
    const settings = {
      currentAssistantId: 'assistant-1',
      chatModelId: 'mock-model',
      assistants: [
        {
          id: 'assistant-1',
          modelId: 'mock-model',
          toolPreferences: {},
          enabledToolNames: [],
          skillPreferences: {},
        },
      ],
      providers: [{ id: 'mock-provider', apiType: 'openai' }],
      chatOptions: {},
      mcp: {},
      continuationOptions: {
        primaryRequestTimeoutMs: 30000,
        streamFallbackRecoveryEnabled: true,
      },
      skills: {},
    } as any
    const agentService = {
      getSystemPromptSnapshotStore: jest.fn(() => null),
      getPromptSourceWatcher: jest.fn(() => ({
        getRevision: jest.fn(() => 1),
        setWatchedPaths: jest.fn(),
      })),
    } as any

    const result = await resolveAgentApiRunInput({
      request: {
        prompt: '总结这些资料',
        context: [
          { type: 'file', path: 'Daily/2026-05-29.md' },
          { type: 'folder', path: 'Projects/YOLO' },
          { type: 'skill', name: 'skill-creator' },
          { type: 'markdown', path: 'Docs/spec.md', content: '# Spec' },
          { type: 'text', content: '补充说明' },
        ],
      },
      conversationId: 'conversation-1',
      abortSignal: new AbortController().signal,
      app,
      settings,
      agentService,
      mcpManager: {} as any,
    })

    expect(result.input.messages).toHaveLength(1)
    expect(result.input.messages[0]).toMatchObject({
      role: 'user',
      content: {
        root: {
          children: [
            {
              children: [{ text: '总结这些资料', type: 'text' }],
              type: 'paragraph',
            },
          ],
          type: 'root',
        },
      },
      mentionables: [
        { type: 'file', file },
        { type: 'folder', folder },
      ],
      selectedSkills: [
        {
          name: 'skill-creator',
          description: 'Create skills',
          path: 'builtin://skills/skill-creator',
        },
      ],
    })
    expect((result.input.messages[0] as ChatUserMessage).promptContent).toEqual(
      {
        prompt: [
          '总结这些资料',
          'Markdown context: Docs/spec.md\n\n```markdown\n# Spec\n```',
          '补充说明',
        ].join('\n\n'),
        mentionables: [
          { type: 'file', file },
          { type: 'folder', folder },
        ],
        selectedSkills: [
          {
            name: 'skill-creator',
            description: 'Create skills',
            path: 'builtin://skills/skill-creator',
          },
        ],
      },
    )
  })

  it('uses request.messages when provided instead of building from prompt', async () => {
    const messages: ChatMessage[] = [
      {
        role: 'user',
        id: 'user-1',
        content: null,
        promptContent: 'Outline the topic',
        mentionables: [],
      },
      {
        role: 'assistant',
        id: 'assistant-1',
        content: 'Outline result',
      },
      {
        role: 'user',
        id: 'user-2',
        content: null,
        promptContent: 'Turn the outline into knowledge points',
        mentionables: [],
      },
    ]

    const result = await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({ messages }),
    )

    expect(result.input.messages).toBe(messages)
    expect(result.sourceUserMessageId).toBe('user-2')
    expect(mockCompilePlainUserMessagePrompt).not.toHaveBeenCalled()
  })

  it('uses request.workspaceScope when provided', async () => {
    const workspaceScope = { enabled: true, include: ['ref/'], exclude: [] }

    const result = await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({ prompt: 'Read refs', workspaceScope }),
    )

    expect(result.input.workspaceScope).toBe(workspaceScope)

    const fallbackResult = await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({ prompt: 'No refs' }),
    )

    expect(fallbackResult.input.workspaceScope).toBeNull()
  })

  it('uses an explicit request model before the assistant model', async () => {
    await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({
        prompt: 'Generate learning content',
        modelId: 'learning-model',
      }),
    )

    expect(jest.mocked(getChatModelClient)).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'learning-model' }),
    )
  })

  it('rejects an explicit assistant id that names no assistant', async () => {
    await expect(
      resolveAgentApiRunInput(
        buildResolveAgentApiRunInputArgs({
          prompt: 'hi',
          assistantId: 'deleted-assistant',
        }),
      ),
    ).rejects.toThrow('Unknown assistantId: deleted-assistant')
  })

  it('throws when neither prompt nor messages is provided', async () => {
    await expect(
      resolveAgentApiRunInput(buildResolveAgentApiRunInputArgs({})),
    ).rejects.toThrow('Either prompt or messages must be provided')
  })

  it('expands a capability tier into the host tool grant and bashReadOnly', async () => {
    jest.mocked(resolveChatModeRuntime).mockReturnValueOnce({
      loopConfig: {
        maxAutoIterations: 100,
      },
      allowedToolNames: [
        AGENT_CAPABILITY_TOOL_NAMES.bash,
        AGENT_CAPABILITY_TOOL_NAMES.edit,
        'server__search',
      ],
      toolPreferences: undefined,
      yoloApplies: true,
    } as unknown as ReturnType<typeof resolveChatModeRuntime>)

    const result = await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({
        prompt: 'Read a few notes',
        capability: 'vault-read',
      }),
    )

    // 'vault-read' grants the bash identity only, and carries the read-only
    // constraint separately — the same expansion the module path used to do
    // for itself before the tier moved down here.
    expect(result.input.allowedToolNames).toEqual([
      AGENT_CAPABILITY_TOOL_NAMES.bash,
    ])
    expect(result.input.bashReadOnly).toBe(true)
  })

  it('lets an explicit tool list and bashReadOnly win over the capability tier', async () => {
    const result = await resolveAgentApiRunInput(
      buildResolveAgentApiRunInputArgs({
        prompt: 'Read a few notes',
        capability: 'vault-read',
        tools: { allowedToolNames: ['server__search'] },
        bashReadOnly: false,
      }),
    )

    expect(result.input.allowedToolNames).toEqual(['server__search'])
    expect(result.input.bashReadOnly).toBe(false)
  })

  it('only narrows runtime allowed tools', () => {
    expect(
      narrowAllowedToolNames(
        ['yolo_local__fs_read', 'server__search'],
        ['server__search', 'server__write'],
      ),
    ).toEqual(['server__search'])

    expect(narrowAllowedToolNames(undefined, ['server__search'])).toEqual([])
  })

  it('unions an in-process server tool names into allowedToolNames instead of narrowing them', () => {
    const server: InProcessToolServer = {
      listTools: () => [
        {
          name: 'emit_card',
          description: 'x',
          inputSchema: { type: 'object' },
        },
      ],
      callTool: jest.fn(),
    }

    expect(
      mergeInProcessServerToolNames(['server__search'], {
        name: 'module-learning-abc',
        server,
      }),
    ).toEqual(['server__search', 'module-learning-abc__emit_card'])

    // No in-process server: passes the input through unchanged, undefined included.
    expect(mergeInProcessServerToolNames(undefined, undefined)).toBeUndefined()
    expect(mergeInProcessServerToolNames(['a'], undefined)).toEqual(['a'])

    // A server with no tools doesn't force an empty array into being.
    expect(
      mergeInProcessServerToolNames(undefined, {
        name: 'module-learning-abc',
        server: { listTools: () => [], callTool: jest.fn() },
      }),
    ).toBeUndefined()
  })

  it('maps legacy agent-full API mode to agent with YOLO enabled', async () => {
    const resolveRuntimeMock = jest.mocked(resolveChatModeRuntime)
    resolveRuntimeMock.mockClear()

    const result = await resolveAgentApiRunInput({
      request: {
        prompt: 'Run this',
        mode: 'agent-full',
      },
      conversationId: 'conversation-1',
      abortSignal: new AbortController().signal,
      app: {
        vault: {
          getFileByPath: jest.fn(() => null),
          getFolderByPath: jest.fn(() => null),
        },
      } as unknown as import('obsidian').App,
      settings: {
        currentAssistantId: 'assistant-1',
        chatModelId: 'mock-model',
        assistants: [
          {
            id: 'assistant-1',
            modelId: 'mock-model',
            enabledToolNames: [],
          },
        ],
        providers: [{ id: 'mock-provider', apiType: 'openai' }],
        chatOptions: {},
        mcp: {},
        continuationOptions: {
          primaryRequestTimeoutMs: 30000,
          streamFallbackRecoveryEnabled: true,
        },
        skills: {},
      } as any,
      agentService: {
        getSystemPromptSnapshotStore: jest.fn(() => null),
        getPromptSourceWatcher: jest.fn(() => ({
          getRevision: jest.fn(() => 1),
          setWatchedPaths: jest.fn(),
        })),
      } as any,
      mcpManager: {} as any,
    })

    expect(resolveRuntimeMock).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'agent' }),
    )
    expect(result.input.isToolApprovalBypassed?.()).toBe(true)
  })

  it('converts state snapshots into text deltas and completion events', () => {
    const previous = {
      assistantTextById: new Map<string, string>(),
      toolStatusById: new Map(),
    }
    const firstState = buildState({
      status: 'running',
      assistantContent: 'Hello',
      generationState: 'streaming',
    })

    const first = conversationStateToEvents({
      state: firstState,
      sourceUserMessageId: 'user-1',
      previous,
    })
    expect(first.events).toEqual([
      {
        type: 'state',
        conversationId: 'conversation-1',
        status: 'running',
      },
      {
        type: 'text',
        conversationId: 'conversation-1',
        messageId: 'assistant-1',
        text: 'Hello',
        delta: 'Hello',
        streaming: true,
      },
    ])

    const completed = conversationStateToEvents({
      state: buildState({
        status: 'completed',
        assistantContent: 'Hello world',
        generationState: 'completed',
      }),
      sourceUserMessageId: 'user-1',
      previous: first.nextTracker,
    })

    expect(completed.events).toEqual([
      {
        type: 'state',
        conversationId: 'conversation-1',
        status: 'completed',
      },
      {
        type: 'text',
        conversationId: 'conversation-1',
        messageId: 'assistant-1',
        text: 'Hello world',
        delta: ' world',
        streaming: false,
      },
      {
        type: 'completed',
        conversationId: 'conversation-1',
        text: 'Hello world',
      },
    ])
  })

  it('uses empty delta when assistant content shrinks', () => {
    const previous = conversationStateToEvents({
      state: buildState({
        status: 'running',
        assistantContent: 'Longer text',
        generationState: 'streaming',
      }),
      sourceUserMessageId: 'user-1',
      previous: {
        assistantTextById: new Map<string, string>(),
        toolStatusById: new Map(),
      },
    }).nextTracker

    const next = conversationStateToEvents({
      state: buildState({
        status: 'running',
        assistantContent: 'Short',
        generationState: 'streaming',
      }),
      sourceUserMessageId: 'user-1',
      previous,
    })

    expect(next.events[1]).toMatchObject({
      type: 'text',
      text: 'Short',
      delta: '',
    })
  })

  it('emits tool status changes for the source user message', () => {
    const result = conversationStateToEvents({
      state: buildState({
        status: 'running',
        assistantContent: '',
        generationState: 'streaming',
        toolStatus: ToolCallResponseStatus.PendingApproval,
      }),
      sourceUserMessageId: 'user-1',
      previous: {
        assistantTextById: new Map<string, string>(),
        toolStatusById: new Map(),
      },
    })

    expect(result.events).toContainEqual({
      type: 'tool',
      conversationId: 'conversation-1',
      toolCallId: 'tool-1',
      name: 'server__search',
      status: 'awaiting_approval',
    })
  })
})

describe('AgentRunApi in-process tool server lifecycle', () => {
  const buildService = ({
    mcpManager,
    agentServiceOverrides,
  }: {
    mcpManager: McpManager
    agentServiceOverrides: Partial<AgentSessionService>
  }) => {
    const settings = {
      currentAssistantId: 'assistant-1',
      chatModelId: 'mock-model',
      assistants: [
        {
          id: 'assistant-1',
          modelId: 'mock-model',
          toolPreferences: {},
          enabledToolNames: [],
          skillPreferences: {},
        },
      ],
      providers: [{ id: 'mock-provider', apiType: 'openai' }],
      chatOptions: {},
      continuationOptions: {
        primaryRequestTimeoutMs: 30000,
        streamFallbackRecoveryEnabled: true,
      },
      skills: {},
    } as unknown as YoloSettings
    const agentService = {
      getSystemPromptSnapshotStore: jest.fn(() => null),
      getPromptSourceWatcher: jest.fn(() => ({
        getRevision: jest.fn(() => 1),
        setWatchedPaths: jest.fn(),
      })),
      abortConversation: jest.fn(() => false),
      ...agentServiceOverrides,
    } as unknown as AgentSessionService

    return new AgentRunApi({
      app: { vault: {} } as unknown as App,
      getSettings: () => settings,
      getAgentService: () => agentService,
      getMcpManager: async () => mcpManager,
    })
  }

  const collect = async <T>(iterable: AsyncIterable<T>): Promise<T[]> => {
    const out: T[] = []
    for await (const value of iterable) out.push(value)
    return out
  }

  const emitCardServer: InProcessToolServer = {
    listTools: () => [
      { name: 'emit_card', description: 'x', inputSchema: { type: 'object' } },
    ],
    callTool: async () => ({
      status: ToolCallResponseStatus.Success,
      data: { type: 'text', text: 'ok' },
    }),
  }

  it('registers the in-process server before the run starts and disposes it once the run completes', async () => {
    const dispose = jest.fn()
    const registerInProcessServer = jest.fn(() => dispose)
    const mcpManager = { registerInProcessServer } as unknown as McpManager
    let capturedInput: { allowedToolNames?: string[] } | undefined

    const agentService = buildService({
      mcpManager,
      agentServiceOverrides: {
        subscribe: jest.fn((conversationId, callback) => {
          callback({
            conversationId,
            status: 'completed',
            messages: [],
          } as unknown as AgentConversationState)
          return () => undefined
        }),
        run: jest.fn(async (input) => {
          capturedInput = input.input as { allowedToolNames?: string[] }
          return { conversationId: input.conversationId }
        }) as unknown as AgentSessionService['run'],
      },
    })

    const events = await collect(
      agentService.stream({
        prompt: 'hi',
        tools: {
          inProcessServer: {
            name: 'module-learning-abc',
            server: emitCardServer,
          },
        },
      }),
    )

    expect(registerInProcessServer).toHaveBeenCalledWith(
      'module-learning-abc',
      emitCardServer,
    )
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(capturedInput?.allowedToolNames).toContain(
      'module-learning-abc__emit_card',
    )
    expect(events.some((event) => event.type === 'completed')).toBe(true)
  })

  it('still disposes the in-process server when resolving the run input throws before the loop starts', async () => {
    const dispose = jest.fn()
    const registerInProcessServer = jest.fn(() => dispose)
    const mcpManager = { registerInProcessServer } as unknown as McpManager

    const agentService = buildService({
      mcpManager,
      agentServiceOverrides: {
        subscribe: jest.fn(() => () => undefined),
        run: jest.fn(),
      },
    })

    // Neither `prompt` nor `messages` is set: resolveAgentApiRunInput throws
    // synchronously, well after registration but before the run loop starts.
    const events = await collect(
      agentService.stream({
        tools: {
          inProcessServer: {
            name: 'module-learning-abc',
            server: emitCardServer,
          },
        },
      }),
    )

    expect(registerInProcessServer).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(events).toEqual([expect.objectContaining({ type: 'error' })])
  })

  it('disposes the in-process server on an aborted run', async () => {
    const dispose = jest.fn()
    const registerInProcessServer = jest.fn(() => dispose)
    const mcpManager = { registerInProcessServer } as unknown as McpManager
    const abortController = new AbortController()

    const agentService = buildService({
      mcpManager,
      agentServiceOverrides: {
        subscribe: jest.fn((conversationId, callback) => {
          callback({
            conversationId,
            status: 'aborted',
            messages: [],
          } as unknown as AgentConversationState)
          return () => undefined
        }),
        run: jest.fn(
          async () => undefined,
        ) as unknown as AgentSessionService['run'],
        abortConversation: jest.fn(() => true),
      },
    })

    const events = await collect(
      agentService.stream({
        prompt: 'hi',
        tools: {
          inProcessServer: {
            name: 'module-learning-abc',
            server: emitCardServer,
          },
        },
        abortSignal: abortController.signal,
      }),
    )

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(events.some((event) => event.type === 'state')).toBe(true)
  })

  it('does not touch the McpManager registry when no in-process server is requested', async () => {
    const registerInProcessServer = jest.fn()
    const mcpManager = { registerInProcessServer } as unknown as McpManager

    const agentService = buildService({
      mcpManager,
      agentServiceOverrides: {
        subscribe: jest.fn((conversationId, callback) => {
          callback({
            conversationId,
            status: 'completed',
            messages: [],
          } as unknown as AgentConversationState)
          return () => undefined
        }),
        run: jest.fn(
          async () => undefined,
        ) as unknown as AgentSessionService['run'],
      },
    })

    await collect(agentService.stream({ prompt: 'hi' }))

    expect(registerInProcessServer).not.toHaveBeenCalled()
  })
})

function buildResolveAgentApiRunInputArgs(request: YoloAgentRunRequest) {
  const settings = {
    currentAssistantId: 'assistant-1',
    chatModelId: 'mock-model',
    assistants: [
      {
        id: 'assistant-1',
        modelId: 'mock-model',
        toolPreferences: {},
        enabledToolNames: [],
        skillPreferences: {},
      },
    ],
    providers: [{ id: 'mock-provider', apiType: 'openai' }],
    chatOptions: {},
    mcp: {},
    continuationOptions: {
      primaryRequestTimeoutMs: 30000,
      streamFallbackRecoveryEnabled: true,
    },
    skills: {},
  } as unknown as YoloSettings
  const agentService = {
    getSystemPromptSnapshotStore: jest.fn(() => null),
    getPromptSourceWatcher: jest.fn(() => ({
      getRevision: jest.fn(() => 1),
      setWatchedPaths: jest.fn(),
    })),
  } as unknown as AgentSessionService

  return {
    request,
    conversationId: 'conversation-1',
    abortSignal: new AbortController().signal,
    app: { vault: {} } as unknown as App,
    settings,
    agentService,
    mcpManager: {} as McpManager,
  }
}

function buildState({
  status,
  assistantContent,
  generationState,
  toolStatus,
}: {
  status: AgentConversationState['status']
  assistantContent: string
  generationState: 'streaming' | 'completed'
  toolStatus?: ToolCallResponseStatus
}): AgentConversationState {
  return {
    conversationId: 'conversation-1',
    status,
    messages: [
      {
        role: 'user',
        id: 'user-1',
        content: null,
        promptContent: 'Prompt',
        mentionables: [],
      },
      {
        role: 'assistant',
        id: 'assistant-1',
        content: assistantContent,
        metadata: {
          generationState,
          sourceUserMessageId: 'user-1',
        },
      },
      ...(toolStatus
        ? [
            {
              role: 'tool' as const,
              id: 'tool-message-1',
              metadata: {
                sourceUserMessageId: 'user-1',
              },
              toolCalls: [
                {
                  request: {
                    id: 'tool-1',
                    name: 'server__search',
                  },
                  response: {
                    status: toolStatus,
                  } as ToolCallResponse,
                },
              ],
            },
          ]
        : []),
    ],
  }
}

import { ChatModel } from '../../types/chat-model.types'
import { LLMRequestNonStreaming } from '../../types/llm/request'
import { createCompleteToolCallArguments } from '../../types/tool-call.types'

import { GeminiProvider } from './gemini'

const args = (value: Record<string, unknown>, rawText?: string) =>
  createCompleteToolCallArguments({ value, rawText })

describe('GeminiProvider response parsing', () => {
  it('replays preserved Gemini parts without flattening them', () => {
    const contents = GeminiProvider.buildRequestContents([
      {
        role: 'assistant',
        content: '这段内容应被忽略',
        providerMetadata: {
          gemini: {
            parts: [
              {
                type: 'text',
                text: '',
                thought: true,
                thoughtSignature: 'sig-think',
              },
              {
                type: 'functionCall',
                id: 'call-native-1',
                name: 'yolo_local__fs_edit',
                args: {
                  path: 'note.md',
                  oldText: 'hi',
                  newText: 'hello',
                },
              },
            ],
          },
        },
        tool_calls: [
          {
            id: 'call-ignored',
            name: 'yolo_local__fs_read',
            arguments: args({ path: 'ignored.md' }),
          },
        ],
      },
    ])

    expect(contents).toEqual([
      {
        role: 'model',
        parts: [
          {
            text: '',
            thought: true,
            thoughtSignature: 'sig-think',
          },
          {
            functionCall: {
              id: 'call-native-1',
              name: 'yolo_local__fs_edit',
              args: {
                path: 'note.md',
                oldText: 'hi',
                newText: 'hello',
              },
            },
          },
        ],
      },
    ])
  })

  it('drops empty Gemini text parts during replay', () => {
    const contents = GeminiProvider.buildRequestContents([
      {
        role: 'assistant',
        content: '',
        providerMetadata: {
          gemini: {
            parts: [
              {
                type: 'text',
                text: '',
              },
              {
                type: 'functionCall',
                id: 'call-native-2',
                name: 'yolo_local__fs_read',
                args: { path: 'note.md' },
              },
            ],
          },
        },
      },
    ])

    expect(contents).toEqual([
      {
        role: 'model',
        parts: [
          {
            functionCall: {
              id: 'call-native-2',
              name: 'yolo_local__fs_read',
              args: { path: 'note.md' },
            },
          },
        ],
      },
    ])
  })

  it('replays assistant tool calls and tool responses as Gemini turns', () => {
    const contents = GeminiProvider.buildRequestContents([
      { role: 'user', content: '帮我读一下 README' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call-1',
            name: 'yolo_local__fs_read',
            arguments: args({ path: 'README.md' }),
            metadata: {
              thoughtSignature: 'sig-1',
            },
          },
        ],
      },
      {
        role: 'tool',
        tool_call: {
          id: 'call-1',
          name: 'yolo_local__fs_read',
          arguments: args({ path: 'README.md' }),
        },
        content: '# README',
      },
    ])

    expect(contents).toEqual([
      {
        role: 'user',
        parts: [{ text: '帮我读一下 README' }],
      },
      {
        role: 'model',
        parts: [
          {
            thoughtSignature: 'sig-1',
            functionCall: {
              id: 'call-1',
              name: 'yolo_local__fs_read',
              args: { path: 'README.md' },
            },
          },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call-1',
              name: 'yolo_local__fs_read',
              response: { result: '# README' },
            },
          },
        ],
      },
    ])
  })

  it('keeps multiple tool calls in one model turn before grouped responses', () => {
    const contents = GeminiProvider.buildRequestContents([
      {
        role: 'assistant',
        content: '我先检查两个文件',
        tool_calls: [
          {
            id: 'call-1',
            name: 'yolo_local__fs_read',
            arguments: args({ path: 'a.md' }),
            metadata: {
              thoughtSignature: 'sig-a',
            },
          },
          {
            id: 'call-2',
            name: 'yolo_local__fs_read',
            arguments: args({ path: 'b.md' }),
            metadata: {
              thoughtSignature: 'sig-b',
            },
          },
        ],
      },
      {
        role: 'tool',
        tool_call: {
          id: 'call-1',
          name: 'yolo_local__fs_read',
          arguments: args({ path: 'a.md' }),
        },
        content: 'A',
      },
      {
        role: 'tool',
        tool_call: {
          id: 'call-2',
          name: 'yolo_local__fs_read',
          arguments: args({ path: 'b.md' }),
        },
        content: 'B',
      },
    ])

    expect(contents).toEqual([
      {
        role: 'model',
        parts: [
          { text: '我先检查两个文件' },
          {
            thoughtSignature: 'sig-a',
            functionCall: {
              id: 'call-1',
              name: 'yolo_local__fs_read',
              args: { path: 'a.md' },
            },
          },
          {
            thoughtSignature: 'sig-b',
            functionCall: {
              id: 'call-2',
              name: 'yolo_local__fs_read',
              args: { path: 'b.md' },
            },
          },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call-1',
              name: 'yolo_local__fs_read',
              response: { result: 'A' },
            },
          },
          {
            functionResponse: {
              id: 'call-2',
              name: 'yolo_local__fs_read',
              response: { result: 'B' },
            },
          },
        ],
      },
    ])
  })

  it('answers an invoke_tool call under the name the model actually called', () => {
    // The gateway rewrites the request to the tool `invoke_tool` wrapped, so
    // the stored response names a tool Gemini was never given. The response
    // has to go back under the envelope's name or Gemini rejects the turn.
    const contents = GeminiProvider.buildRequestContents([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call-1',
            name: 'yolo_local__invoke_tool',
            arguments: args({
              tool_name: 'notion__notion-search',
              arguments: { query: 'x' },
            }),
          },
        ],
      },
      {
        role: 'tool',
        tool_call: {
          id: 'call-1',
          name: 'notion__notion-search',
          arguments: args({ query: 'x' }),
        },
        content: 'hit',
      },
    ])

    expect(contents[1]).toEqual({
      role: 'user',
      parts: [
        {
          functionResponse: {
            id: 'call-1',
            name: 'yolo_local__invoke_tool',
            response: { result: 'hit' },
          },
        },
      ],
    })
  })

  it('preserves assistant tool-only turns without dropping function calls', () => {
    const contents = GeminiProvider.buildRequestContents([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call-3',
            name: 'yolo_local__fs_list',
            arguments: args({ path: '/' }),
            metadata: {
              thoughtSignature: 'sig-tool-only',
            },
          },
        ],
      },
    ])

    expect(contents).toEqual([
      {
        role: 'model',
        parts: [
          {
            thoughtSignature: 'sig-tool-only',
            functionCall: {
              id: 'call-3',
              name: 'yolo_local__fs_list',
              args: { path: '/' },
            },
          },
        ],
      },
    ])
  })

  it('keeps tool calls when finish reason is STOP in non-stream response', () => {
    const parsed = GeminiProvider.parseNonStreamingResponse(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  functionCall: {
                    id: 'fc-1',
                    name: 'yolo_local__fs_read',
                    args: { path: 'note.md' },
                  },
                },
              ],
            },
          },
        ],
      },
      'gemini-2.5-flash',
      'msg-1',
    )

    expect(parsed.choices[0]?.finish_reason).toBe('STOP')
    expect(parsed.choices[0]?.message.tool_calls?.length).toBe(1)
    expect(parsed.choices[0]?.message.tool_calls?.[0]?.function.name).toBe(
      'yolo_local__fs_read',
    )
    expect(parsed.choices[0]?.message.providerMetadata).toEqual({
      gemini: {
        parts: [
          {
            type: 'functionCall',
            id: 'fc-1',
            name: 'yolo_local__fs_read',
            args: { path: 'note.md' },
          },
        ],
      },
    })
  })

  it('extracts stream tool calls with their thought signature from parts', () => {
    const parsed = GeminiProvider.createStreamingChunkParser()(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  thoughtSignature: 'sig-stream-1',
                  functionCall: {
                    id: 'fc-2',
                    name: 'yolo_local__fs_search',
                    args: { query: 'TODO' },
                  },
                },
              ],
            },
          },
        ],
      },
      'gemini-2.5-flash',
      'msg-2',
    )

    expect(parsed.choices[0]?.delta.tool_calls?.length).toBe(1)
    expect(parsed.choices[0]?.delta.tool_calls?.[0]?.function?.name).toBe(
      'yolo_local__fs_search',
    )
    expect(
      parsed.choices[0]?.delta.tool_calls?.[0]?.metadata?.thoughtSignature,
    ).toBe('sig-stream-1')
  })

  it('numbers tool calls across the chunks of one stream', () => {
    const parse = GeminiProvider.createStreamingChunkParser()
    const chunkWithCalls = (
      ...calls: { name: string; args: Record<string, unknown> }[]
    ) => ({
      candidates: [
        {
          content: {
            parts: calls.map((functionCall) => ({ functionCall })),
          },
        },
      ],
    })

    const first = parse(
      chunkWithCalls({ name: 'fs_read', args: { path: 'a.md' } }),
      'gemini-2.5-flash',
      'msg-3',
    )
    const second = parse(
      chunkWithCalls(
        { name: 'fs_read', args: { path: 'b.md' } },
        { name: 'terminal_command', args: { command: 'ls' } },
      ),
      'gemini-2.5-flash',
      'msg-3',
    )

    expect(
      first.choices[0]?.delta.tool_calls?.map((call) => call.index),
    ).toEqual([0])
    expect(
      second.choices[0]?.delta.tool_calls?.map((call) => call.index),
    ).toEqual([1, 2])

    const nextStream = GeminiProvider.createStreamingChunkParser()(
      chunkWithCalls({ name: 'fs_read', args: { path: 'c.md' } }),
      'gemini-2.5-flash',
      'msg-4',
    )
    expect(
      nextStream.choices[0]?.delta.tool_calls?.map((call) => call.index),
    ).toEqual([0])
  })

  it('attaches thought signature metadata to non-stream tool calls', () => {
    const parsed = GeminiProvider.parseNonStreamingResponse(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  thoughtSignature: 'sig-nonstream-1',
                  functionCall: {
                    id: 'fc-3',
                    name: 'yolo_local__fs_list',
                    args: { path: '/' },
                  },
                },
              ],
            },
          },
        ],
      },
      'gemini-2.5-flash',
      'msg-3',
    )

    expect(
      parsed.choices[0]?.message.tool_calls?.[0]?.metadata?.thoughtSignature,
    ).toBe('sig-nonstream-1')
  })
})

describe('GeminiProvider.sanitizeSchemaForGemini', () => {
  it('injects items fallback for array properties missing items (issue #293)', () => {
    const schema = {
      type: 'object',
      properties: {
        elements: {
          type: 'array',
          description: 'Array of elements',
        },
        coordinate: { type: 'array' },
      },
    }

    const result = GeminiProvider.sanitizeSchemaForGemini(schema) as {
      properties: {
        elements: { type: string; items: unknown; description: string }
        coordinate: { type: string; items: unknown }
      }
    }

    expect(result.properties.elements.items).toEqual({ type: 'string' })
    expect(result.properties.elements.description).toBe('Array of elements')
    expect(result.properties.coordinate.items).toEqual({ type: 'string' })
  })

  it('preserves existing items and recursively sanitizes them', () => {
    const schema = {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          tags: { type: 'array' },
        },
      },
    }

    const result = GeminiProvider.sanitizeSchemaForGemini(schema) as {
      type: string
      items: {
        type: string
        additionalProperties?: unknown
        properties: { tags: { items: unknown } }
      }
    }

    expect(result.items.type).toBe('object')
    expect(result.items.additionalProperties).toBeUndefined()
    expect(result.items.properties.tags.items).toEqual({ type: 'string' })
  })

  it('still strips additionalProperties (regression for original behavior)', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
      },
    }

    const result = GeminiProvider.sanitizeSchemaForGemini(schema) as Record<
      string,
      unknown
    >

    expect(result.additionalProperties).toBeUndefined()
    expect(result.type).toBe('object')
  })

  it('leaves non-array schemas without items untouched', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        age: { type: 'integer' },
      },
    }

    const result = GeminiProvider.sanitizeSchemaForGemini(schema) as {
      properties: Record<string, { items?: unknown }>
    }

    expect(result.properties.name.items).toBeUndefined()
    expect(result.properties.age.items).toBeUndefined()
  })
})

describe('GeminiProvider.prepareTools', () => {
  const baseModel = {
    providerId: 'gemini',
    providerType: 'gemini',
    id: 'gemini-3-pro-preview',
    model: 'gemini-3-pro-preview',
  } as unknown as ChatModel

  const buildRequest = (
    overrides: Partial<LLMRequestNonStreaming> = {},
  ): LLMRequestNonStreaming =>
    ({
      model: 'gemini-3-pro-preview',
      messages: [],
      ...overrides,
    }) as LLMRequestNonStreaming

  const fnTool = (name: string) =>
    ({
      type: 'function',
      function: {
        name,
        description: `${name} description`,
        parameters: {
          type: 'object' as const,
          properties: { q: { type: 'string' } },
        },
      },
    }) as unknown as NonNullable<LLMRequestNonStreaming['tools']>[number]

  it('merges all function declarations into a single tool entry', () => {
    const prepared = GeminiProvider.prepareTools(
      buildRequest({
        tools: [fnTool('alpha'), fnTool('beta'), fnTool('gamma')],
      }),
      baseModel,
    )

    expect(prepared).toBeDefined()
    expect(prepared!.tools).toHaveLength(1)
    expect(prepared!.tools[0]).toEqual({
      functionDeclarations: [
        expect.objectContaining({ name: 'alpha' }),
        expect.objectContaining({ name: 'beta' }),
        expect.objectContaining({ name: 'gamma' }),
      ],
    })
    expect(prepared!.toolConfig).toBeUndefined()
  })

  const withGeminiTools = (tools: {
    webSearch?: boolean
    urlContext?: boolean
  }): ChatModel =>
    ({
      ...baseModel,
      builtinToolProvider: 'gemini',
      builtinTools: {
        gemini: {
          webSearch: { enabled: tools.webSearch === true },
          urlContext: { enabled: tools.urlContext === true },
        },
      },
    }) as unknown as ChatModel

  it('sets toolConfig whenever a Gemini built-in tool is enabled', () => {
    const prepared = GeminiProvider.prepareTools(
      buildRequest(),
      withGeminiTools({ webSearch: true }),
    )

    expect(prepared).toBeDefined()
    expect(prepared!.tools).toEqual([{ googleSearch: {} }])
    expect(prepared!.toolConfig).toEqual({
      includeServerSideToolInvocations: true,
    })
  })

  it('adds includeServerSideToolInvocations when built-in and function tools coexist', () => {
    const prepared = GeminiProvider.prepareTools(
      buildRequest({ tools: [fnTool('alpha')] }),
      withGeminiTools({ webSearch: true, urlContext: true }),
    )

    expect(prepared).toBeDefined()
    expect(prepared!.tools).toEqual([
      { googleSearch: {} },
      { urlContext: {} },
      {
        functionDeclarations: [expect.objectContaining({ name: 'alpha' })],
      },
    ])
    expect(prepared!.toolConfig).toEqual({
      includeServerSideToolInvocations: true,
    })
  })

  it('returns undefined when no tools are configured', () => {
    expect(
      GeminiProvider.prepareTools(buildRequest(), baseModel),
    ).toBeUndefined()
  })
})

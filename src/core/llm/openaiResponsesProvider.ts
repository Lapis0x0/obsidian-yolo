import OpenAI from 'openai'
import type {
  Response,
  ResponseCreateParamsStreaming,
  ResponseStreamEvent,
} from 'openai/resources/responses/responses'

import { PROVIDER_PRESET_INFO } from '../../constants'
import { ChatModel } from '../../types/chat-model.types'
import {
  LLMOptions,
  LLMRequestNonStreaming,
  LLMRequestStreaming,
} from '../../types/llm/request'
import {
  LLMResponseNonStreaming,
  LLMResponseStreaming,
} from '../../types/llm/response'
import { LLMProvider, RequestTransportMode } from '../../types/provider.types'
import {
  REASONING_META,
  resolveRequestReasoningLevel,
} from '../../types/reasoning'
import { getBuiltinProviderTools } from '../../utils/llm/model-tools'
import { resolveProviderBaseUrl } from '../../utils/llm/provider-base-url'
import { toProviderHeadersRecord } from '../../utils/llm/provider-headers'

import { BaseLLMProvider } from './base'
import { ChatGPTOAuthResponsesAdapter } from './chatgptOAuthResponsesAdapter'
import { extractEmbeddingVector } from './embedding-utils'
import {
  LLMAPIKeyInvalidException,
  LLMAPIKeyNotSetException,
  LLMRateLimitExceededException,
} from './exception'
import { ModelRequestPolicy, resolveSdkMaxRetries } from './requestPolicy'
import {
  AutoPromotedTransportMode,
  createRequestTransportMemoryKey,
  resolveRequestTransportMode,
  runWithRequestTransport,
  runWithRequestTransportForStream,
} from './requestTransport'
import { WrapTransportFetch, createTransportClients } from './transportClients'

export class OpenAIResponsesProvider extends BaseLLMProvider<LLMProvider> {
  private readonly adapter = new ChatGPTOAuthResponsesAdapter()
  private readonly browserClient: OpenAI
  private readonly obsidianClient: OpenAI
  private readonly nodeClient: OpenAI
  private requestTransportMode: RequestTransportMode
  private readonly requestTransportMemoryKey: string
  private onAutoPromoteTransportMode?: (mode: AutoPromotedTransportMode) => void

  private promoteTransportMode = (mode: AutoPromotedTransportMode) => {
    if (this.requestTransportMode === mode) {
      return
    }

    this.provider.additionalSettings = {
      ...(this.provider.additionalSettings ?? {}),
      requestTransportMode: mode,
    }
    this.requestTransportMode = mode
    this.onAutoPromoteTransportMode?.(mode)
  }

  private applyReasoningEffort(
    model: ChatModel,
    request: LLMRequestNonStreaming,
  ): LLMRequestNonStreaming
  private applyReasoningEffort(
    model: ChatModel,
    request: LLMRequestStreaming,
  ): LLMRequestStreaming
  private applyReasoningEffort(
    model: ChatModel,
    request: LLMRequestNonStreaming | LLMRequestStreaming,
  ): LLMRequestNonStreaming | LLMRequestStreaming {
    const level = resolveRequestReasoningLevel(model, request.reasoningLevel)
    if (level === undefined || level === 'auto' || request.reasoning_effort) {
      return request
    }
    const reasoning_effort = REASONING_META[level]
      .effort as LLMRequestNonStreaming['reasoning_effort']
    return {
      ...request,
      reasoning_effort,
    }
  }

  constructor(
    provider: LLMProvider,
    options?: {
      onAutoPromoteTransportMode?: (mode: AutoPromotedTransportMode) => void
      requestPolicy?: ModelRequestPolicy
      wrapFetch?: WrapTransportFetch
    },
  ) {
    super(provider)
    this.onAutoPromoteTransportMode = options?.onAutoPromoteTransportMode
    const defaultHeaders = toProviderHeadersRecord(provider.customHeaders)
    this.requestTransportMemoryKey = createRequestTransportMemoryKey({
      providerType: provider.presetType,
      providerId: provider.id,
      baseUrl: provider.baseUrl,
    })
    this.requestTransportMode = resolveRequestTransportMode({
      additionalSettings: provider.additionalSettings,
      hasCustomBaseUrl: !!provider.baseUrl,
      memoryKey: this.requestTransportMemoryKey,
    })
    const clientOptions = {
      apiKey: provider.apiKey ?? '',
      baseURL: resolveProviderBaseUrl(provider),
      dangerouslyAllowBrowser: true,
      defaultHeaders,
      maxRetries: resolveSdkMaxRetries({
        requestPolicy: options?.requestPolicy,
        requestTransportMode: this.requestTransportMode,
      }),
      timeout: options?.requestPolicy?.timeoutMs,
    }
    const clients = createTransportClients(
      (transportFetch) =>
        new OpenAI({
          ...clientOptions,
          fetch: options?.wrapFetch?.(transportFetch) ?? transportFetch,
        }),
      { providerId: provider.id, protocol: 'openai' },
    )
    this.browserClient = clients.browserClient
    this.obsidianClient = clients.obsidianClient
    this.nodeClient = clients.nodeClient
  }

  // Keyless presets (OpenAI Compatible, Ollama, LM Studio) may point the
  // Responses API type at a local server that needs no API key; the chat
  // completions path already sends those requests without one.
  private requiresApiKey(): boolean {
    return PROVIDER_PRESET_INFO[this.provider.presetType]?.requireApiKey ?? true
  }

  private mergeBuiltinProviderTools(
    model: ChatModel,
    body: ResponseCreateParamsStreaming,
  ): ResponseCreateParamsStreaming {
    // Only hosted web-search families are forwarded on the Responses transport.
    // Other families (`openrouter:web_search`, `grok:live_search`,
    // `gemini:web_search`) are dropped — they target different endpoints and
    // rewriting them here would change user intent.
    //
    // The two supported families serialize to different tool types on purpose.
    // OpenAI's hosted search is `web_search_preview`; DeepSeek only recognizes
    // the bare `web_search` type and silently ignores `web_search_preview` —
    // it answers 200 without ever searching, so reusing OpenAI's mapping would
    // fail invisibly.
    const builtinTools = getBuiltinProviderTools(model)
    const hostedSearchTypes = builtinTools.flatMap((t) => {
      if (t.type === 'web_search') return ['web_search_preview' as const]
      if (t.type === 'deepseek:web_search') return ['web_search' as const]
      return []
    })
    if (hostedSearchTypes.length === 0) {
      return body
    }

    return {
      ...body,
      tools: [
        ...(body.tools ?? []),
        // `web_search` is not in the SDK's tool union yet; cast the entries.
        ...(hostedSearchTypes.map((type) => ({
          type,
        })) as unknown as NonNullable<ResponseCreateParamsStreaming['tools']>),
      ],
    }
  }

  async generateResponse(
    model: ChatModel,
    request: LLMRequestNonStreaming,
    options?: LLMOptions,
  ): Promise<LLMResponseNonStreaming> {
    if (this.requiresApiKey() && !this.browserClient.apiKey) {
      throw new LLMAPIKeyNotSetException(
        `Provider ${this.provider.id} API key is missing. Please set it in settings menu.`,
      )
    }

    try {
      const body = this.mergeBuiltinProviderTools(
        model,
        this.adapter.buildRequest(
          this.applyCustomModelParameters(model, {
            ...this.applyReasoningEffort(model, request),
            stream: false,
          }),
        ) as ResponseCreateParamsStreaming,
      )

      const response = await runWithRequestTransport({
        mode: this.requestTransportMode,
        memoryKey: this.requestTransportMemoryKey,
        onAutoPromoteTransportMode: this.promoteTransportMode,
        runBrowser: () =>
          this.browserClient.responses.create(body as never, {
            signal: options?.signal,
          }) as Promise<Response>,
        runObsidian: () =>
          this.obsidianClient.responses.create(body as never, {
            signal: options?.signal,
          }) as Promise<Response>,
        runNode: () =>
          this.nodeClient.responses.create(body as never, {
            signal: options?.signal,
          }) as Promise<Response>,
      })
      return this.adapter.parseResponse(response)
    } catch (error) {
      if (error instanceof OpenAI.AuthenticationError) {
        throw new LLMAPIKeyInvalidException(
          'OpenAI API key is invalid. Please update it in settings menu.',
          error,
        )
      }
      throw error
    }
  }

  async streamResponse(
    model: ChatModel,
    request: LLMRequestStreaming,
    options?: LLMOptions,
  ): Promise<AsyncIterable<LLMResponseStreaming>> {
    if (this.requiresApiKey() && !this.browserClient.apiKey) {
      throw new LLMAPIKeyNotSetException(
        `Provider ${this.provider.id} API key is missing. Please set it in settings menu.`,
      )
    }

    const body = this.mergeBuiltinProviderTools(
      model,
      this.adapter.buildRequest(
        this.applyCustomModelParameters(
          model,
          this.applyReasoningEffort(model, request),
        ),
      ) as ResponseCreateParamsStreaming,
    )

    const stream = await runWithRequestTransportForStream({
      mode: this.requestTransportMode,
      memoryKey: this.requestTransportMemoryKey,
      onAutoPromoteTransportMode: this.promoteTransportMode,
      signal: options?.signal,
      createBrowserStream: (signal) =>
        this.browserClient.responses.create(body, {
          signal: signal ?? options?.signal,
        }) as Promise<AsyncIterable<ResponseStreamEvent>>,
      createObsidianStream: (signal) =>
        this.obsidianClient.responses.create(body, {
          signal: signal ?? options?.signal,
        }) as Promise<AsyncIterable<ResponseStreamEvent>>,
      createNodeStream: (signal) =>
        this.nodeClient.responses.create(body, {
          signal: signal ?? options?.signal,
        }) as Promise<AsyncIterable<ResponseStreamEvent>>,
    })
    const adapter = this.adapter

    return {
      async *[Symbol.asyncIterator]() {
        yield* adapter.parseStream(stream)
      },
    }
  }

  async getEmbedding(
    model: string,
    text: string,
    options?: { dimensions?: number },
  ): Promise<number[]> {
    if (this.requiresApiKey() && !this.browserClient.apiKey) {
      throw new LLMAPIKeyNotSetException(
        `Provider ${this.provider.id} API key is missing. Please set it in settings menu.`,
      )
    }

    const dimensionsParam = options?.dimensions
      ? { dimensions: options.dimensions }
      : {}
    try {
      const embedding = await runWithRequestTransport({
        mode: this.requestTransportMode,
        memoryKey: this.requestTransportMemoryKey,
        onAutoPromoteTransportMode: this.promoteTransportMode,
        runBrowser: () =>
          this.browserClient.embeddings.create({
            model,
            input: text,
            ...dimensionsParam,
          }),
        runObsidian: () =>
          this.obsidianClient.embeddings.create({
            model,
            input: text,
            ...dimensionsParam,
          }),
        runNode: () =>
          this.nodeClient.embeddings.create({
            model,
            input: text,
            ...dimensionsParam,
          }),
      })
      return extractEmbeddingVector(embedding)
    } catch (error) {
      if ((error as { status?: number }).status === 429) {
        throw new LLMRateLimitExceededException(
          'OpenAI API rate limit exceeded. Please try again later.',
        )
      }
      throw error
    }
  }
}

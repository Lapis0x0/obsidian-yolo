import { LLMAPIKeyNotSetException } from './exception'
import { OpenAIResponsesProvider } from './openaiResponsesProvider'

const createProvider = (presetType: string, apiKey?: string) =>
  new OpenAIResponsesProvider({
    id: 'test-responses',
    presetType,
    apiType: 'openai-responses',
    apiKey,
    baseUrl: 'http://127.0.0.1:8000/v1',
    enable: true,
    models: [],
    customHeaders: [],
    additionalSettings: { requestTransportMode: 'node' },
  } as never)

const model = {
  id: 'local-model',
  providerId: 'test-responses',
  model: 'local-model',
} as never

const request = {
  model: 'local-model',
  messages: [{ role: 'user', content: 'hi' }],
} as never

const stubNodeResponsesCreate = (provider: OpenAIResponsesProvider) => {
  const create = jest.fn().mockResolvedValue({
    id: 'resp_1',
    object: 'response',
    created_at: 0,
    model: 'local-model',
    status: 'completed',
    output: [
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: 'OK', annotations: [] }],
      },
    ],
  })
  ;(
    provider as unknown as {
      nodeClient: { responses: { create: typeof create } }
    }
  ).nodeClient = { responses: { create } }
  return create
}

describe('OpenAIResponsesProvider API key requirement', () => {
  it('sends requests without an API key for keyless presets', async () => {
    const provider = createProvider('openai-compatible')
    const create = stubNodeResponsesCreate(provider)

    const response = await provider.generateResponse(model, request)

    expect(create).toHaveBeenCalledTimes(1)
    expect(response.choices[0]?.message?.content).toBe('OK')
  })

  it('still requires an API key for presets that need one', async () => {
    const provider = createProvider('openai')
    const create = stubNodeResponsesCreate(provider)

    await expect(provider.generateResponse(model, request)).rejects.toThrow(
      LLMAPIKeyNotSetException,
    )
    await expect(provider.streamResponse(model, request)).rejects.toThrow(
      LLMAPIKeyNotSetException,
    )
    expect(create).not.toHaveBeenCalled()
  })
})

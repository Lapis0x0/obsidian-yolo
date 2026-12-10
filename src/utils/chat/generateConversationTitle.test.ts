import { executeSingleTurn } from '../../core/ai/single-turn'
import { getChatModelClient } from '../../core/llm/manager'
import type { YoloSettings } from '../../settings/schema/setting.types'

import {
  buildConversationTitleInput,
  generateConversationTitleText,
} from './generateConversationTitle'

jest.mock('../../core/llm/manager', () => ({ getChatModelClient: jest.fn() }))
jest.mock('../../core/ai/single-turn', () => ({ executeSingleTurn: jest.fn() }))

const mockedGetChatModelClient = getChatModelClient as jest.MockedFunction<
  typeof getChatModelClient
>
const mockedExecuteSingleTurn = executeSingleTurn as jest.MockedFunction<
  typeof executeSingleTurn
>

describe('buildConversationTitleInput', () => {
  it('builds title input from plain prompt content', () => {
    expect(
      buildConversationTitleInput({
        role: 'user',
        id: 'u1',
        content: null,
        promptContent: 'Fix the scroll bug',
        mentionables: [],
      }),
    ).toBe('User first message:\nFix the scroll bug')
  })

  it('returns null when the user message has no signal', () => {
    expect(
      buildConversationTitleInput({
        role: 'user',
        id: 'u1',
        content: null,
        promptContent: null,
        mentionables: [],
      }),
    ).toBeNull()
  })
})

describe('generateConversationTitleText', () => {
  const messages = [
    {
      role: 'user' as const,
      id: 'u1',
      content: null,
      promptContent: 'Fix the scroll bug',
      mentionables: [],
    },
  ]
  const settingsWith = (chatTitleModelId: string) =>
    ({
      chatModelId: 'openai/default-chat',
      chatTitleModelId,
      chatOptions: {},
    }) as unknown as YoloSettings

  beforeEach(() => {
    jest.clearAllMocks()
    mockedGetChatModelClient.mockReturnValue({
      providerClient: {},
      model: { model: 'm' },
    } as unknown as ReturnType<typeof getChatModelClient>)
    mockedExecuteSingleTurn.mockResolvedValue({
      content: 'Scroll bug',
      toolCalls: [],
    } as unknown as Awaited<ReturnType<typeof executeSingleTurn>>)
  })

  it('uses the chosen title model', async () => {
    await expect(
      generateConversationTitleText({
        settings: settingsWith('openai/title-model'),
        language: 'en',
        messages,
      }),
    ).resolves.toEqual({ ok: true, title: 'Scroll bug' })
    expect(mockedGetChatModelClient).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'openai/title-model' }),
    )
  })

  it('follows the default chat model when no title model is chosen', async () => {
    await generateConversationTitleText({
      settings: settingsWith(''),
      language: 'en',
      messages,
    })
    expect(mockedGetChatModelClient).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'openai/default-chat' }),
    )
  })
})

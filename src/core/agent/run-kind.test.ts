import { getLocalFileToolServerName } from '../mcp/localFileTools'
import { getToolName } from '../mcp/tool-name-utils'

import {
  type AgentRunKind,
  CHAT_RUN,
  HEADLESS_RUN,
  canDelegateSubagent,
  getCallerSystemPrompt,
  isToolBlockedForRunKind,
  offersInlineVisuals,
} from './run-kind'

const localTool = (shortName: string) =>
  getToolName(getLocalFileToolServerName(), shortName)

const callerPrompt: AgentRunKind = {
  kind: 'caller-prompt',
  systemPrompt: 'Module prompt',
}
const subagent: AgentRunKind = { kind: 'subagent', systemPrompt: 'Child' }

describe('run kind', () => {
  it('only caller-prompt and subagent runs carry their own system prompt', () => {
    expect(getCallerSystemPrompt(CHAT_RUN)).toBeNull()
    expect(getCallerSystemPrompt(HEADLESS_RUN)).toBeNull()
    expect(getCallerSystemPrompt(callerPrompt)).toBe('Module prompt')
    expect(getCallerSystemPrompt(subagent)).toBe('Child')
  })

  it('host-assembled runs may delegate; caller-prompt and subagent runs may not', () => {
    expect(canDelegateSubagent(CHAT_RUN)).toBe(true)
    expect(canDelegateSubagent(HEADLESS_RUN)).toBe(true)
    expect(canDelegateSubagent(callerPrompt)).toBe(false)
    expect(canDelegateSubagent(subagent)).toBe(false)
  })

  it.each([
    ['chat', false],
    ['headless', false],
    ['caller-prompt', true],
    ['subagent', true],
  ] as const)(
    'a %s run blocks delegation and asking the user: %s',
    (kind, blocked) => {
      expect(
        isToolBlockedForRunKind(kind, localTool('delegate_subagent')),
      ).toBe(blocked)
      expect(
        isToolBlockedForRunKind(kind, localTool('ask_user_question')),
      ).toBe(blocked)
    },
  )

  it('offers inline visuals only to chat runs', () => {
    expect(offersInlineVisuals(CHAT_RUN)).toBe(true)
    expect(offersInlineVisuals(HEADLESS_RUN)).toBe(false)
    expect(offersInlineVisuals(callerPrompt)).toBe(false)
    expect(offersInlineVisuals(subagent)).toBe(false)
  })

  it('never blocks ordinary tools', () => {
    for (const kind of [
      'chat',
      'headless',
      'caller-prompt',
      'subagent',
    ] as const) {
      expect(isToolBlockedForRunKind(kind, localTool('fs_edit'))).toBe(false)
    }
  })
})

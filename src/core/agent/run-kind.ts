import { getLocalFileToolServerName } from '../mcp/localFileTools'
import { getToolName } from '../mcp/tool-name-utils'

import { DELEGATE_SUBAGENT_TOOL_SHORT_NAME } from './subagent/constants'

/**
 * What kind of agent run this is. Declared by whoever starts the run — the
 * only party that actually knows — and read downstream by prompt assembly and
 * the tool gateway, which must never infer it from implementation details
 * such as "was a system prompt supplied".
 *
 * - `chat`: a YOLO chat surface (chat view, Quick Ask) starts the run and
 *   renders the reply to the user.
 * - `headless`: the host assembles the prompt but a program consumes the
 *   reply — external agent tasks, and `plugin.agent` callers that supply no
 *   system prompt. The user can still be reached: an external task that asks
 *   a question goes to "waiting for user" and is answered inside YOLO.
 * - `caller-prompt`: the caller supplies the complete system prompt and the
 *   host's section assembly is skipped — module runs (`host.agent.stream`,
 *   whose `systemPrompt` is required) and `plugin.agent` callers that supply
 *   one.
 * - `subagent`: a child run dispatched by `delegate_subagent`; its prompt is
 *   the subagent prompt plus the parent mode's environment.
 */
export type AgentRunKind =
  | Readonly<{ kind: 'chat' }>
  | Readonly<{ kind: 'headless' }>
  | Readonly<{ kind: 'caller-prompt'; systemPrompt: string }>
  | Readonly<{ kind: 'subagent'; systemPrompt: string }>

export const CHAT_RUN: AgentRunKind = Object.freeze({ kind: 'chat' })
export const HEADLESS_RUN: AgentRunKind = Object.freeze({ kind: 'headless' })

type RunKindRules = Readonly<{
  /** The run may dispatch a subagent (`delegate_subagent`). */
  delegateSubagent: boolean
  /** The run may pause to ask the user (`ask_user_question`). */
  askUser: boolean
  /**
   * The reply is rendered by a YOLO chat surface, so it may carry
   * `yolo-visual` blocks. Anything a program consumes would receive raw HTML.
   */
  inlineVisuals: boolean
}>

/**
 * Everything a run kind permits, in one table. A subagent may not recurse and
 * has nobody to ask. A caller-prompt run gets neither either: it carries no
 * parent context to delegate from, and nothing about its caller promises a
 * user who would answer. Only a chat run's reply is rendered where a visual
 * can be drawn.
 */
const RUN_KIND_RULES: Readonly<Record<AgentRunKind['kind'], RunKindRules>> =
  Object.freeze({
    chat: { delegateSubagent: true, askUser: true, inlineVisuals: true },
    headless: { delegateSubagent: true, askUser: true, inlineVisuals: false },
    'caller-prompt': {
      delegateSubagent: false,
      askUser: false,
      inlineVisuals: false,
    },
    subagent: { delegateSubagent: false, askUser: false, inlineVisuals: false },
  })

const DELEGATE_SUBAGENT_TOOL_NAME = getToolName(
  getLocalFileToolServerName(),
  DELEGATE_SUBAGENT_TOOL_SHORT_NAME,
)
// The tool's own `name` lives in its definition module; importing that here
// would pull the whole tool graph into every consumer of this file.
const ASK_USER_TOOL_NAME = getToolName(
  getLocalFileToolServerName(),
  'ask_user_question',
)

/**
 * The complete system prompt the caller supplied, or null when the host
 * assembles it from sections.
 */
export function getCallerSystemPrompt(run: AgentRunKind): string | null {
  return run.kind === 'caller-prompt' || run.kind === 'subagent'
    ? run.systemPrompt
    : null
}

export function canDelegateSubagent(run: AgentRunKind): boolean {
  return RUN_KIND_RULES[run.kind].delegateSubagent
}

export function offersInlineVisuals(run: AgentRunKind): boolean {
  return RUN_KIND_RULES[run.kind].inlineVisuals
}

/** True when a run of this kind must not call `toolName`, whatever settings say. */
export function isToolBlockedForRunKind(
  kind: AgentRunKind['kind'],
  toolName: string,
): boolean {
  const rules = RUN_KIND_RULES[kind]
  return (
    (toolName === DELEGATE_SUBAGENT_TOOL_NAME && !rules.delegateSubagent) ||
    (toolName === ASK_USER_TOOL_NAME && !rules.askUser)
  )
}

import type { AcpAgentProfile } from '../acp/agent-profile'

import { resolveOpencodeCommand } from './resolve-command'

/**
 * OpenCode's ACP plug-in point: `opencode acp` over stdio.
 *
 * Authentication is deliberately absent, as with CodeBuddy: the one method
 * OpenCode advertises is "run `opencode auth login` in the terminal", so the
 * agent runs on whatever provider credentials the CLI already has. Until
 * then a turn fails with the provider's own error, which surfaces as-is.
 */
export const opencodeAgentProfile: AcpAgentProfile = {
  runtimeId: 'opencode',
  displayName: 'OpenCode',
  resolveCommand: (env, cliPathOverride) =>
    resolveOpencodeCommand(env, process.platform, cliPathOverride),
  // `/compact` summarizes the session and replies in prose rather than
  // emitting a structured ACP event, so `AcpCliRuntime.compact()` draws the
  // `compaction_boundary` itself once the prompt resolves.
  compactCommand: '/compact',
  // The `effort` option lists `default` alongside low/medium/high/xhigh.
  autoThoughtLevelValueId: 'default',
  /**
   * OpenCode's session mode is an agent: `build` executes tools under the
   * user's own OpenCode permission config, `plan` is read-only. There is no
   * mode that approves more than `build` does — what still asks is whatever
   * that config sets to "ask", and YOLO answers those prompts on the
   * client's side, so YOLO stays on `build`.
   */
  resolveSessionModeId: ({ mode }) => (mode === 'plan' ? 'plan' : 'build'),
  /**
   * OpenCode lists its skills together with its own commands (`/init`,
   * `/review`, `/goal`…) and plugin commands, with nothing telling them
   * apart. All of them are offered: each runs the same way, as `/name`
   * prompt text, so the list stays useful even where an entry is a command
   * rather than a skill. Only `/compact` is left out, since the product's
   * own compaction control already drives it.
   */
  isSkillCommand: (command) => command.name !== 'compact',
}

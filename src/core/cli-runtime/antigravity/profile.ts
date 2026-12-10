import type { AcpAgentProfile } from '../acp/agent-profile'

import { resolveAntigravityCommand } from './resolve-command'

/**
 * The Antigravity CLI's ACP plug-in point: `agy acp` over stdio.
 *
 * Authentication is deliberately absent, as with CodeBuddy: signing in with
 * Google completes in a browser, which an Obsidian pane cannot host, so the
 * agent runs on whatever credential the CLI already cached — the user signs
 * in once by running `agy` in a terminal. Until then `session/new` fails with
 * the CLI's own error, which surfaces to the user as-is.
 */
export const antigravityAgentProfile: AcpAgentProfile = {
  runtimeId: 'antigravity',
  displayName: 'Antigravity',
  resolveCommand: (env, cliPathOverride) =>
    resolveAntigravityCommand(env, process.platform, cliPathOverride),
  // `/compact` summarizes the history and replies in prose rather than
  // emitting a structured ACP event, so `AcpCliRuntime.compact()` draws the
  // `compaction_boundary` itself once the prompt resolves.
  compactCommand: '/compact',
  /**
   * The CLI advertises four session modes: `default` (ask before edits and
   * commands), `accept-edits` (approve edits in the workspace), `auto`
   * (approve edits and safe commands, still ask before irreversible actions)
   * and `plan`.
   *
   * YOLO maps to `auto`, the most permissive mode a session can switch to:
   * skipping every approval is only a process-wide launch flag
   * (`--dangerously-skip-permissions`), which would apply to every
   * conversation sharing the process, Agent ones included.
   */
  resolveSessionModeId: ({ mode, yoloEnabled }) => {
    if (mode === 'plan') return 'plan'
    return yoloEnabled ? 'auto' : 'accept-edits'
  },
  /**
   * The CLI lists its skills together with its own workflow commands
   * (`/goal`, `/boost`, `/schedule`…), with nothing telling them apart. All
   * of them are offered: each runs the same way, as `/name` prompt text, so
   * the list stays useful even where an entry is a command rather than a
   * skill. Only `/compact` is left out, since the product's own compaction
   * control already drives it.
   */
  isSkillCommand: (command) => command.name !== 'compact',
}

import type { AcpResolvedCommand } from '../acp/agent-profile'
import {
  findExecutableInDirectories,
  joinForPlatform,
  resolveConfiguredExecutable,
  resolvePathEntries,
  resolveUserHome,
} from '../executable-lookup'

/**
 * The Antigravity CLI installs a single `agy` binary, by default into
 * `~/.local/bin`, which a shell that was never restarted after install may
 * still be missing from PATH. Other install locations are reachable through
 * the Settings → Agent path override.
 *
 * `antigravity` is deliberately not probed: that name launches the
 * Antigravity IDE, not the CLI.
 */
export const findAntigravityExecutable = async (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<string | null> => {
  const home = resolveUserHome(env, platform)
  const commonEntries =
    platform === 'win32'
      ? []
      : [
          joinForPlatform(platform, home, '.local', 'bin'),
          '/usr/local/bin',
          '/opt/homebrew/bin',
          '/usr/bin',
        ]
  const names =
    platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy.bat', 'agy'] : ['agy']

  return findExecutableInDirectories(
    [...resolvePathEntries(env, platform), ...commonEntries],
    names,
    platform,
  )
}

/**
 * Resolves the Antigravity CLI and its ACP launch args. `cliPathOverride`
 * (Settings → Agent) takes priority; falls back to PATH auto-detection.
 * Returns `null` when it cannot be found at all.
 *
 * `agy acp` serves ACP on stdio and starts every session on its ask-first
 * `default` mode; the product's Agent/Plan/YOLO state is applied per session
 * afterwards via `session/set_mode` (see `profile.ts`).
 */
export const resolveAntigravityCommand = async (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  cliPathOverride?: string,
): Promise<AcpResolvedCommand | null> => {
  const home = resolveUserHome(env, platform)
  const command =
    (await resolveConfiguredExecutable(cliPathOverride, home, platform)) ??
    (await findAntigravityExecutable(env, platform))
  if (!command) return null
  return { command, args: ['acp'] }
}

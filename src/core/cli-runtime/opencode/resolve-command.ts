import type { AcpResolvedCommand } from '../acp/agent-profile'
import {
  findExecutableInDirectories,
  joinForPlatform,
  resolveConfiguredExecutable,
  resolvePathEntries,
  resolveUserHome,
} from '../executable-lookup'

/**
 * OpenCode's install script puts a single `opencode` binary into
 * `~/.opencode/bin` and appends that directory to the shell's rc file, which
 * a shell that was never restarted after install may still be missing. The
 * other ways to install it — the npm package `opencode-ai`, Homebrew, Bun —
 * land in their usual bin directories, listed after it. Anything else is
 * reachable through the Settings → Agent path override.
 */
export const findOpencodeExecutable = async (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<string | null> => {
  const home = resolveUserHome(env, platform)
  const commonEntries =
    platform === 'win32'
      ? [
          home ? joinForPlatform(platform, home, '.opencode', 'bin') : '',
          env.APPDATA ? joinForPlatform(platform, env.APPDATA, 'npm') : '',
          home ? joinForPlatform(platform, home, '.bun', 'bin') : '',
        ]
      : [
          joinForPlatform(platform, home, '.opencode', 'bin'),
          joinForPlatform(platform, home, '.npm-global', 'bin'),
          joinForPlatform(platform, home, '.bun', 'bin'),
          joinForPlatform(platform, home, '.local', 'bin'),
          '/usr/local/bin',
          '/opt/homebrew/bin',
          '/usr/bin',
        ]
  const names =
    platform === 'win32'
      ? ['opencode.exe', 'opencode.cmd', 'opencode.bat', 'opencode']
      : ['opencode']

  return findExecutableInDirectories(
    [...resolvePathEntries(env, platform), ...commonEntries],
    names,
    platform,
  )
}

/**
 * Resolves the OpenCode CLI and its ACP launch args. `cliPathOverride`
 * (Settings → Agent) takes priority; falls back to PATH auto-detection.
 * Returns `null` when it cannot be found at all.
 *
 * `opencode acp` serves ACP on stdio and starts every session in its `build`
 * mode; the product's Agent/Plan state is applied per session afterwards
 * (see `profile.ts`).
 */
export const resolveOpencodeCommand = async (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  cliPathOverride?: string,
): Promise<AcpResolvedCommand | null> => {
  const home = resolveUserHome(env, platform)
  const command =
    (await resolveConfiguredExecutable(cliPathOverride, home, platform)) ??
    (await findOpencodeExecutable(env, platform))
  if (!command) return null
  return { command, args: ['acp'] }
}

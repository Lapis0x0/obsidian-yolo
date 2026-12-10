import { getCliPathOverride } from '../cli-path-override'
import { loadLoginShellEnvironment } from '../login-shell-env'
import type { CliRuntimeFactory, CliRuntimeFactoryDeps } from '../types'

import { opencodeAgentProfile } from './profile'
import { resolveOpencodeCommand } from './resolve-command'

export type OpencodeRuntimeFactoryDeps = CliRuntimeFactoryDeps

const HOST_KEY = 'default'
const NOT_FOUND_MESSAGE =
  'The OpenCode CLI (opencode) was not found on this device. Install it from opencode.ai, or set a custom CLI path in Settings → Agent, then retry.'

/**
 * Builds the OpenCode runtime over the CLI's own ACP server.
 *
 * Every conversation shares one pooled subprocess, as with CodeBuddy: ACP
 * multiplexes sessions over a single connection, and the pool reclaims the
 * process once no conversation still binds it.
 *
 * Command resolution re-runs on every host respawn, so installing the CLI or
 * setting a path override after startup takes effect on the next attempt
 * without restarting Obsidian.
 */
export const createOpencodeRuntimeFactory = async (
  deps: OpencodeRuntimeFactoryDeps,
): Promise<CliRuntimeFactory> => {
  const { AcpCliRuntime } = await import('../acp/AcpCliRuntime')
  const { AcpHostPool } = await import('../acp/host')

  const resolveProcessOptions = async () => {
    const env = (await loadLoginShellEnvironment()) as NodeJS.ProcessEnv
    const cliPathOverride = getCliPathOverride(deps.app, 'opencode')
    const resolved = await resolveOpencodeCommand(
      env,
      process.platform,
      cliPathOverride,
    )
    if (!resolved) throw new Error(NOT_FOUND_MESSAGE)
    return {
      command: resolved.command,
      args: resolved.args,
      cwd: deps.vaultPath,
    }
  }

  const hostPool = new AcpHostPool(() => ({
    runtimeId: 'opencode',
    clientName: 'obsidian-yolo',
    resolveProcessOptions,
  }))

  return {
    create: (createDeps) => {
      let hostPromise: ReturnType<typeof hostPool.acquire> | null = null
      let acquired = false
      return new AcpCliRuntime('opencode', {
        cwd: createDeps.vaultPath,
        app: createDeps.app,
        resolveHost: () => {
          if (!hostPromise) {
            acquired = true
            hostPromise = hostPool.acquire(HOST_KEY)
          }
          return hostPromise
        },
        releaseHost: () => {
          if (!acquired) return
          acquired = false
          hostPromise = null
          hostPool.release(HOST_KEY)
        },
        profile: opencodeAgentProfile,
      })
    },
    dispose: () => hostPool.dispose(),
  }
}

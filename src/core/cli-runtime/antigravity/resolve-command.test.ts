/* eslint-disable import/no-nodejs-modules -- exercises the desktop-only Antigravity executable discovery boundary */
import { access } from 'node:fs/promises'
/* eslint-enable import/no-nodejs-modules */

import {
  findAntigravityExecutable,
  resolveAntigravityCommand,
} from './resolve-command'

jest.mock('node:fs/promises', () => ({
  access: jest.fn(),
  constants: { X_OK: 1 },
}))

const mockedAccess = jest.mocked(access)

const only = (...paths: string[]) => {
  const allowed = new Set(paths)
  mockedAccess.mockImplementation(async (candidate) => {
    if (allowed.has(String(candidate))) return
    throw new Error('ENOENT')
  })
}

describe('Antigravity executable discovery', () => {
  beforeEach(() => mockedAccess.mockRejectedValue(new Error('ENOENT')))

  it('prefers agy from PATH', async () => {
    only('/custom/bin/agy', '/home/me/.local/bin/agy')

    await expect(
      findAntigravityExecutable(
        { PATH: '/custom/bin:/usr/bin', HOME: '/home/me' },
        'linux',
      ),
    ).resolves.toBe('/custom/bin/agy')
  })

  it('falls back to the installer’s ~/.local/bin a stale shell PATH misses', async () => {
    only('/home/me/.local/bin/agy')

    await expect(
      findAntigravityExecutable(
        { PATH: '/usr/bin', HOME: '/home/me' },
        'linux',
      ),
    ).resolves.toBe('/home/me/.local/bin/agy')
  })

  /** `antigravity` on PATH is the IDE launcher, not the CLI. */
  it('does not mistake the IDE launcher for the CLI', async () => {
    only('/usr/local/bin/antigravity')

    await expect(
      findAntigravityExecutable(
        { PATH: '/usr/local/bin', HOME: '/home/me' },
        'linux',
      ),
    ).resolves.toBeNull()
  })

  it('finds agy.exe on Windows', async () => {
    only('C:\\tools\\agy.exe')

    await expect(
      findAntigravityExecutable(
        { Path: 'C:\\tools', USERPROFILE: 'C:\\Users\\me' },
        'win32',
      ),
    ).resolves.toBe('C:\\tools\\agy.exe')
  })
})

describe('resolveAntigravityCommand', () => {
  beforeEach(() => mockedAccess.mockRejectedValue(new Error('ENOENT')))

  it('starts the ACP server', async () => {
    only('/usr/local/bin/agy')

    await expect(
      resolveAntigravityCommand({ PATH: '/usr/local/bin' }, 'linux'),
    ).resolves.toEqual({ command: '/usr/local/bin/agy', args: ['acp'] })
  })

  it('lets the Settings path override win over auto-detection', async () => {
    only('/opt/custom/agy', '/usr/local/bin/agy')

    await expect(
      resolveAntigravityCommand(
        { PATH: '/usr/local/bin' },
        'linux',
        '/opt/custom/agy',
      ),
    ).resolves.toEqual({ command: '/opt/custom/agy', args: ['acp'] })
  })

  it('returns null when agy is nowhere on the device', async () => {
    await expect(
      resolveAntigravityCommand(
        { PATH: '/usr/bin', HOME: '/home/me' },
        'linux',
      ),
    ).resolves.toBeNull()
  })
})

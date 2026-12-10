/* eslint-disable import/no-nodejs-modules -- exercises the desktop-only OpenCode executable discovery boundary */
import { access } from 'node:fs/promises'
/* eslint-enable import/no-nodejs-modules */

import {
  findOpencodeExecutable,
  resolveOpencodeCommand,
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

describe('OpenCode executable discovery', () => {
  beforeEach(() => mockedAccess.mockRejectedValue(new Error('ENOENT')))

  it('prefers opencode from PATH', async () => {
    only('/custom/bin/opencode', '/home/me/.opencode/bin/opencode')

    await expect(
      findOpencodeExecutable(
        { PATH: '/custom/bin:/usr/bin', HOME: '/home/me' },
        'linux',
      ),
    ).resolves.toBe('/custom/bin/opencode')
  })

  it('falls back to the install script’s ~/.opencode/bin a stale shell PATH misses', async () => {
    only('/home/me/.opencode/bin/opencode')

    await expect(
      findOpencodeExecutable({ PATH: '/usr/bin', HOME: '/home/me' }, 'linux'),
    ).resolves.toBe('/home/me/.opencode/bin/opencode')
  })

  it('finds the npm shim on Windows', async () => {
    only('C:\\Users\\me\\AppData\\Roaming\\npm\\opencode.cmd')

    await expect(
      findOpencodeExecutable(
        {
          Path: 'C:\\Windows',
          USERPROFILE: 'C:\\Users\\me',
          APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
        },
        'win32',
      ),
    ).resolves.toBe('C:\\Users\\me\\AppData\\Roaming\\npm\\opencode.cmd')
  })
})

describe('resolveOpencodeCommand', () => {
  beforeEach(() => mockedAccess.mockRejectedValue(new Error('ENOENT')))

  it('starts the ACP server', async () => {
    only('/usr/local/bin/opencode')

    await expect(
      resolveOpencodeCommand({ PATH: '/usr/local/bin' }, 'linux'),
    ).resolves.toEqual({ command: '/usr/local/bin/opencode', args: ['acp'] })
  })

  it('lets the Settings path override win over auto-detection', async () => {
    only('/opt/custom/opencode', '/usr/local/bin/opencode')

    await expect(
      resolveOpencodeCommand(
        { PATH: '/usr/local/bin' },
        'linux',
        '/opt/custom/opencode',
      ),
    ).resolves.toEqual({ command: '/opt/custom/opencode', args: ['acp'] })
  })

  it('returns null when opencode is nowhere on the device', async () => {
    await expect(
      resolveOpencodeCommand({ PATH: '/usr/bin', HOME: '/home/me' }, 'linux'),
    ).resolves.toBeNull()
  })
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fileShellEnvironmentCache } from '../desktop-shell-environment-cache'
import type { ShellEnvironmentCommand } from '../desktop-shell-environment-probes'
import { startDesktopShellEnvironment } from '../desktop-shell-environment-start'
import { captured } from './desktop-shell-environment-cache-fixtures'

const NOW = 1_800_000_000_000
const KEY = { platform: 'darwin' as const, shell: '/bin/zsh', home: '/Users/test' }

let directory = ''
let cacheFile = ''

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'openwaggle-shell-start-'))
  cacheFile = path.join(directory, 'shell-environment.json')
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('the desktop window starting its login-shell environment', () => {
  it('starts the login shell without waiting for the cache read, and applies it after', async () => {
    await fileShellEnvironmentCache(cacheFile).write(
      KEY,
      { environment: { PATH: '/cached/bin' } },
      NOW,
    )
    const runCommand = vi.fn(async (input: ShellEnvironmentCommand) =>
      input.probe === 'login-shell' ? captured('PATH', '/probed/bin') : '',
    )
    const env: Record<string, string | undefined> = {
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/zsh',
      HOME: '/Users/test',
    }
    const started = startDesktopShellEnvironment({
      env,
      platform: 'darwin',
      runCommand,
      cache: fileShellEnvironmentCache(cacheFile),
      now: () => NOW,
    })

    // Before any file work could finish: the probe is under way already.
    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({ probe: 'login-shell' }))
    await started.refreshed
    expect(started.fromCache).toBe(true)
    expect(env.PATH).toBe('/probed/bin:/usr/bin:/bin')
  })
})

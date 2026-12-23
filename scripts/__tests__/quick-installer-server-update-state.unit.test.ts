import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { runInstallerBlock } from '../test-support/installer-blocks'

const execFileAsync = promisify(execFile)
const VERSION = '1.2.0'
const PRIVATE_FILE_MODE = 0o600
const PERMISSION_BITS = 0o777
const ROOT = `openwaggle-host-${VERSION}-linux-x64`

async function hostTarball(directory: string) {
  const stage = path.join(directory, 'stage')
  await fs.mkdir(path.join(stage, ROOT, 'bin'), { recursive: true })
  await fs.mkdir(path.join(stage, ROOT, 'app'), { recursive: true })
  await fs.writeFile(path.join(stage, ROOT, 'bin', 'openwaggle'), '#!/bin/sh\n', { mode: 0o755 })
  await fs.writeFile(
    path.join(stage, ROOT, 'app', 'standalone.json'),
    JSON.stringify({ kind: 'standalone-host', version: VERSION, arch: 'x64' }),
  )
  const tarball = path.join(directory, `${ROOT}.tar.gz`)
  await execFileAsync('tar', ['-czf', tarball, '-C', stage, ROOT])
  return tarball
}

describe('quick installer --server and openwaggle update state (ADR 0095)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.()
  })

  async function hostRootWithTarball() {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-update-state-'))
    cleanups.push(() => fs.rm(directory, { recursive: true, force: true }))
    const hostRoot = path.join(directory, 'host')
    await fs.mkdir(path.join(hostRoot, '1.1.0'), { recursive: true })
    await fs.symlink('1.1.0', path.join(hostRoot, 'current'))
    return { hostRoot, tarball: await hostTarball(directory) }
  }

  it('removes an interrupted update marker once current names the version it installed', async () => {
    const { hostRoot, tarball } = await hostRootWithTarball()
    const marker = path.join(hostRoot, '.pending-update.json')
    await fs.writeFile(marker, JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '1.1.0' }))

    const result = await runInstallerBlock(
      ['SERVER INSTALL'],
      `extract_standalone_host_tarball "$1" "$2" "${VERSION}" x64`,
      [tarball, hostRoot],
    )

    expect('code' in result ? result.code : 0).toBe(0)
    expect(await fs.readlink(path.join(hostRoot, 'current'))).toBe(VERSION)
    expect(existsSync(marker)).toBe(false)
  })

  /**
   * A `flock` on the PATH (macOS has none) that exits with `status` when called as install.sh
   * calls it, and 99 otherwise, and the PATH that finds it.
   */
  async function fakeFlock(status: number) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-fake-flock-'))
    cleanups.push(() => fs.rm(directory, { recursive: true, force: true }))
    await fs.writeFile(
      path.join(directory, 'flock'),
      `#!/bin/sh\n[ "$*" = "-n -E 75 9" ] || exit 99\nexit ${String(status)}\n`,
      {
        mode: 0o755,
      },
    )
    return `${directory}:${process.env.PATH ?? ''}`
  }

  function takeLock(hostRoot: string, pathList: string, then = '') {
    return runInstallerBlock(['SERVER INSTALL'], `PATH="$2"; take_host_update_lock "$1"; ${then}`, [
      hostRoot,
      pathList,
    ])
  }

  it('holds the lock on descriptor 9 of a private .update.lock', async () => {
    const { hostRoot } = await hostRootWithTarball()

    const held = await takeLock(hostRoot, await fakeFlock(0), 'test -e /dev/fd/9 && echo open')

    expect('code' in held ? held.code : 0).toBe(0)
    expect(held.stdout).toBe('open\n')
    const mode = (await fs.stat(path.join(hostRoot, '.update.lock'))).mode & PERMISSION_BITS
    expect(mode).toBe(PRIVATE_FILE_MODE)
  })

  it('refuses while another run holds the lock, and says so', async () => {
    const { hostRoot } = await hostRootWithTarball()

    const refused = await takeLock(hostRoot, await fakeFlock(75), 'echo went-on')

    expect('code' in refused ? refused.code : 0).toBe(2)
    expect(refused.stderr).toContain(
      `Another OpenWaggle install or update is changing ${hostRoot}. Run the installer again once it finishes.`,
    )
    expect(refused.stdout).not.toContain('went-on')
  })

  it('says why when flock fails, or is missing, instead of blaming another run', async () => {
    const { hostRoot } = await hostRootWithTarball()

    for (const status of [1, 64]) {
      const failed = await takeLock(hostRoot, await fakeFlock(status))
      expect('code' in failed ? failed.code : 0).toBe(1)
      expect(failed.stderr).toContain(
        `Could not lock ${hostRoot}/.update.lock: flock exited with status ${String(status)}.`,
      )
    }

    const missing = await takeLock(hostRoot, path.dirname(hostRoot))
    expect('code' in missing ? missing.code : 0).toBe(1)
    expect(missing.stderr).toContain('The flock command (util-linux) is missing')
    expect(missing.stderr).not.toContain('Another OpenWaggle install')
  })

  it('refuses a lock path that is a symbolic link, as openwaggle update does, and writes nothing through it', async () => {
    const { hostRoot } = await hostRootWithTarball()
    const target = path.join(path.dirname(hostRoot), 'elsewhere')
    await fs.writeFile(target, 'kept')
    await fs.symlink(target, path.join(hostRoot, '.update.lock'))

    const result = await takeLock(hostRoot, await fakeFlock(0), 'echo went-on')

    expect('code' in result ? result.code : 0).toBe(1)
    expect(result.stderr).toContain(`${hostRoot}/.update.lock is a symbolic link`)
    expect(result.stdout).not.toContain('went-on')
    expect(await fs.readFile(target, 'utf8')).toBe('kept')
  })

  it('runs a command without the lock descriptor, and lets go of it before setup', async () => {
    const { hostRoot } = await hostRootWithTarball()
    const probe = `sh -c 'test -e /dev/fd/9 && echo open || echo closed'`

    const result = await takeLock(
      hostRoot,
      await fakeFlock(0),
      `${probe}; without_host_update_lock ${probe}; release_host_update_lock; ${probe}`,
    )

    expect(result.stdout).toBe('open\nclosed\nclosed\n')
  })
})

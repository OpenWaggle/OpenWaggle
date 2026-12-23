import { execFile } from 'node:child_process'
import { existsSync, utimesSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { runInstallerBlock } from '../test-support/installer-blocks'

const execFileAsync = promisify(execFile)
const VERSION = '1.2.0'
const BOOT_ID = 'boot-1'
const SECONDS = 1_000
const GRACE_SECONDS = 10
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

  async function deadPid() {
    const exited = execFileAsync('true')
    const pid = exited.child.pid ?? 0
    await exited
    return pid
  }

  async function lockedHostRoot(owner: string | undefined) {
    const { hostRoot } = await hostRootWithTarball()
    const lock = path.join(hostRoot, '.update.lock.d')
    await fs.mkdir(lock)
    if (owner !== undefined) await fs.writeFile(path.join(lock, 'owner'), owner)
    const proc = path.join(path.dirname(hostRoot), 'proc')
    await fs.mkdir(path.join(proc, 'sys', 'kernel', 'random'), { recursive: true })
    await fs.writeFile(path.join(proc, 'sys', 'kernel', 'random', 'boot_id'), `${BOOT_ID}\n`)
    await fs.mkdir(path.join(proc, String(process.pid)))
    const fields = ['S', ...Array.from({ length: 18 }, () => '0'), '200', '0']
    await fs.writeFile(
      path.join(proc, String(process.pid), 'stat'),
      `${String(process.pid)} (node (test)) ${fields.join(' ')}\n`,
    )
    return { hostRoot, lock, proc }
  }

  const owner = (pid: number, start: string, boot = BOOT_ID) =>
    `pid=${String(pid)}\nstart=${start}\nboot=${boot}\n`

  function acquire(hostRoot: string, proc: string, prefix = '') {
    return runInstallerBlock(
      ['SERVER INSTALL'],
      `HOST_LOCK_PROC_ROOT="$2"; ${prefix} acquire_host_update_lock "$1"; cat "$1/.update.lock.d/owner"; release_host_update_lock "$1"`,
      [hostRoot, proc],
    )
  }

  it('refuses while the process the lock names runs, from the same start and boot', async () => {
    const { hostRoot, proc } = await lockedHostRoot(owner(process.pid, '200'))

    const refused = await acquire(hostRoot, proc)

    expect('code' in refused ? refused.code : 0).toBe(2)
    expect(refused.stderr).toContain(`OpenWaggle process ${String(process.pid)} is installing`)
  })

  it.each([
    ['whose process has exited', async () => owner(await deadPid(), '200')],
    ['whose PID a process started later now has', async () => owner(process.pid, '50')],
    ['from an earlier boot', async () => owner(process.pid, '200', 'boot-0')],
  ])('takes over a lock %s, and writes the owner openwaggle update reads', async (_case, make) => {
    const { hostRoot, lock, proc } = await lockedHostRoot(await make())

    const taken = await acquire(hostRoot, proc)

    expect('code' in taken ? taken.code : 0).toBe(0)
    expect(taken.stdout).toMatch(new RegExp(`^pid=\\d+\\nstart=\\d*\\nboot=${BOOT_ID}\\n$`, 'u'))
    expect(existsSync(lock)).toBe(false)
  })

  it('treats a lock without an owner as one being written, then as stale after the grace', async () => {
    const { hostRoot, lock, proc } = await lockedHostRoot(undefined)

    const refused = await acquire(hostRoot, proc)
    expect('code' in refused ? refused.code : 0).toBe(2)
    expect(refused.stderr).toContain('Another OpenWaggle install or update is installing')

    const old = Date.now() / SECONDS - GRACE_SECONDS - 1
    utimesSync(lock, old, old)
    const taken = await acquire(hostRoot, proc)
    expect('code' in taken ? taken.code : 0).toBe(0)
  })

  it('gives the lock back when another run took the stale lock over after this one read it', async () => {
    const dead = await deadPid()
    const { hostRoot, lock, proc } = await lockedHostRoot(owner(dead, '50'))
    const racer = owner(process.pid, '200')
    // The other run claims the stale owner, removes it and writes its own between this run judging
    // the stale owner and claiming it.
    const race = `host_lock_pid_alive() {
      if [ "$1" = "${String(dead)}" ] && [ ! -e "$ROOT.raced" ]; then
        touch "$ROOT.raced"; mv "$LOCK/owner" "$LOCK/owner.claim-other"
        printf '%s' '${racer}' > "$LOCK/owner"; rm "$LOCK/owner.claim-other"
      fi
      [ "$1" != "${String(dead)}" ]
    };`

    const result = await runInstallerBlock(
      ['SERVER INSTALL'],
      `ROOT="$1"; LOCK="$1/.update.lock.d"; HOST_LOCK_PROC_ROOT="$2"; ${race} acquire_host_update_lock "$1"`,
      [hostRoot, proc],
    )

    expect('code' in result ? result.code : 0).toBe(2)
    expect(result.stderr).toContain(`OpenWaggle process ${String(process.pid)} is installing`)
    expect(await fs.readFile(path.join(lock, 'owner'), 'utf8')).toBe(racer)
    expect((await fs.readdir(lock)).filter((name) => name.includes('.claim-'))).toEqual([])
  })

  it('releases the lock and removes the download however the installer exits', async () => {
    const { hostRoot } = await hostRootWithTarball()
    const download = path.join(path.dirname(hostRoot), 'download')
    await fs.mkdir(download)

    const failed = await runInstallerBlock(
      ['SERVER INSTALL'],
      'DOWNLOAD_DIR="$2"; take_host_update_lock_until_exit "$1"; test -d "$1/.update.lock.d"; false',
      [hostRoot, download],
    )

    expect('code' in failed ? failed.code : 0).toBe(1)
    expect(existsSync(path.join(hostRoot, '.update.lock.d'))).toBe(false)
    expect(existsSync(download)).toBe(false)
  })

  it('says why when the lock folder cannot be made, instead of blaming another run', async () => {
    const { hostRoot } = await hostRootWithTarball()
    await fs.writeFile(path.join(hostRoot, '.update.lock.d'), '')

    const result = await runInstallerBlock(['SERVER INSTALL'], 'acquire_host_update_lock "$1"', [
      hostRoot,
    ])

    expect('code' in result ? result.code : 0).toBe(1)
    expect(result.stderr).toContain(`Could not create ${hostRoot}/.update.lock.d, the lock`)
    expect(result.stderr).not.toContain('is installing or updating')
  })

  it('counts a process of another account as running, and only a missing one as gone', async () => {
    const dead = await deadPid()

    const result = await runInstallerBlock(
      ['SERVER INSTALL'],
      `host_lock_pid_alive 1 && echo one-alive; host_lock_pid_alive ${String(dead)} || echo dead-gone`,
    )

    expect(result.stdout).toBe('one-alive\ndead-gone\n')
  })
})

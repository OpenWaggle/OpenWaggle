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

  it('refuses while a live openwaggle update holds the lock, and takes over a stale one', async () => {
    const { hostRoot } = await hostRootWithTarball()
    const lock = path.join(hostRoot, '.update.lock')
    await fs.writeFile(
      lock,
      JSON.stringify({ pid: process.pid, startedAt: '2025-01-01T00:00:00Z' }),
    )

    const refused = await runInstallerBlock(['SERVER INSTALL'], 'acquire_host_update_lock "$1"', [
      hostRoot,
    ])

    expect('code' in refused ? refused.code : 0).toBe(2)
    expect(refused.stderr).toContain(`OpenWaggle process ${String(process.pid)} is installing`)
    const exited = execFileAsync('true')
    const deadPid = exited.child.pid ?? 0
    await exited
    await fs.writeFile(lock, JSON.stringify({ pid: deadPid, startedAt: '2025-01-01T00:00:00Z' }))

    const taken = await runInstallerBlock(
      ['SERVER INSTALL'],
      'acquire_host_update_lock "$1"; cat "$1/.update.lock"; release_host_update_lock "$1"',
      [hostRoot],
    )

    expect('code' in taken ? taken.code : 0).toBe(0)
    expect(taken.stdout).toMatch(/^\{"pid":\d+,"startedAt":"[^"]+"\}$/mu)
    expect(taken.stdout).not.toContain(`"pid":${String(deadPid)},`)
    expect(existsSync(lock)).toBe(false)
  })
})

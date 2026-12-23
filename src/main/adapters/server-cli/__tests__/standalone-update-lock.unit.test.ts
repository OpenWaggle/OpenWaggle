import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { UPDATE_LOCK_FILE_NAME } from '../standalone-update-lock'
import { setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

describe('the standalone update lock (ADR 0095)', () => {
  it('refuses a second run while the first holds the lock, and the sweep leaves the lock alone', async () => {
    const { dependencies, output, hostRoot, livePids, current } = await setUp()
    const lock = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)
    const { promise: stopping, resolve: letFirstStop } = Promise.withResolvers<void>()
    const lockDuringStop: boolean[] = []
    const first = runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      stopHost: async (options) => {
        lockDuringStop.push(existsSync(lock))
        await stopping
        return dependencies.stopHost(options)
      },
    })
    await vi.waitFor(() => expect(lockDuringStop).toEqual([true]))
    livePids.add(2)

    const second = await runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      lockProcess: { ...dependencies.lockProcess, pid: 2 },
    })

    expect(second).toBe(6)
    expect(output.stderr).toContain(
      'OpenWaggle process 1 is installing or updating the Session Host',
    )
    letFirstStop()
    expect(await first).toBe(0)
    expect(await current()).toBe('1.1.0')
    expect(existsSync(lock)).toBe(false)
  })

  it('takes over a lock whose process has exited', async () => {
    const { dependencies, hostRoot, current } = await setUp()
    const lock = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)
    await fs.writeFile(lock, JSON.stringify({ pid: 4242, startedAt: '2025-01-01T00:00:00Z' }))

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(await current()).toBe('1.1.0')
    expect(existsSync(lock)).toBe(false)
  })

  it('treats a lock it cannot read yet as one being written', async () => {
    const { dependencies, output, hostRoot, current } = await setUp()
    await fs.writeFile(path.join(hostRoot, UPDATE_LOCK_FILE_NAME), '')

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)

    expect(output.stderr).toContain('Another OpenWaggle install or update is installing')
    expect(await current()).toBe('1.0.0')
  })

  it('releases the lock when the update fails, and --check never takes it', async () => {
    const { dependencies, hostRoot, livePids } = await setUp({ checksum: 'f'.repeat(64) })
    const lock = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)
    expect(existsSync(lock)).toBe(false)

    livePids.add(2)
    await fs.writeFile(lock, JSON.stringify({ pid: 2, startedAt: '2025-01-01T00:00:00Z' }))
    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(existsSync(lock)).toBe(true)
  })
})

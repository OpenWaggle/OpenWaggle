import { closeSync, existsSync, openSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { flockOutcome, UPDATE_LOCK_FILE_NAME } from '../standalone-update-lock'
import { PENDING_UPDATE_FILE_NAME } from '../standalone-update-pending'
import { setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

const PRIVATE_FILE_MODE = 0o600
const PERMISSION_BITS = 0o777

/** Opens the lock file as another run would, and takes the lock on that descriptor. */
async function holdLock(hostRoot: string, flock: Awaited<ReturnType<typeof setUp>>['flock']) {
  const fd = openSync(path.join(hostRoot, UPDATE_LOCK_FILE_NAME), 'a')
  expect(await flock.tryFlock(fd)).toBe('held')
  return fd
}

describe('the standalone update lock (ADR 0095)', () => {
  it('holds the lock through the update and refuses a second run meanwhile', async () => {
    const { dependencies, output, hostRoot, flock, current } = await setUp()
    const { promise: stopping, resolve: letFirstStop } = Promise.withResolvers<void>()
    const heldDuringStop: boolean[] = []
    const first = runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      stopHost: async (options) => {
        heldDuringStop.push(flock.held())
        await stopping
        return dependencies.stopHost(options)
      },
    })
    await vi.waitFor(() => expect(heldDuringStop).toEqual([true]))

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)

    expect(output.stderr).toContain(
      `Another OpenWaggle install or update is changing ${hostRoot}, so openwaggle update changed nothing.`,
    )
    letFirstStop()
    expect(await first).toBe(0)
    expect(await current()).toBe('1.1.0')
    expect(flock.held()).toBe(false)
    const lockFile = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)
    expect(statSync(lockFile).mode & PERMISSION_BITS).toBe(PRIVATE_FILE_MODE)
  })

  it('refuses while another open file of the lock (as install.sh holds it) has it, and goes ahead once it closes', async () => {
    const { dependencies, hostRoot, flock, current } = await setUp()
    const installer = await holdLock(hostRoot, flock)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')

    closeSync(installer)
    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)
    expect(await current()).toBe('1.1.0')
  })

  it.each([
    [{ failure: 'the flock command (util-linux) is not installed' }],
    [{ failure: 'flock -n exited with status 64' }],
  ])(
    'fails with status 1, changing nothing, when the lock cannot be tried (%o)',
    async (outcome) => {
      const { dependencies, output, hostRoot, flock, current } = await setUp()
      flock.state.outcome = outcome

      expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

      expect(output.stderr).toContain(
        `Could not lock ${path.join(hostRoot, UPDATE_LOCK_FILE_NAME)}, which lets one install or update change the Session Host at a time: ${outcome.failure}`,
      )
      expect(dependencies.stopHost).not.toHaveBeenCalled()
      expect(await current()).toBe('1.0.0')
    },
  )

  it('lets go of the lock when the update fails', async () => {
    const { dependencies, flock } = await setUp({ checksum: 'f'.repeat(64) })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(flock.state.tried).toHaveLength(1)
    expect(flock.held()).toBe(false)
  })

  it('takes no lock without a Host root, and says nothing is installed', async () => {
    const { dependencies, hostRoot, flock } = await setUp()
    await fs.rm(hostRoot, { recursive: true })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(5)

    expect(flock.state.tried).toEqual([])
    expect(existsSync(hostRoot)).toBe(false)
  })

  it('only tries the lock under --check, lets go of it at once, and never creates it', async () => {
    const { dependencies, hostRoot, flock } = await setUp()
    const lockFile = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(flock.state.tried).toEqual([])
    expect(existsSync(lockFile)).toBe(false)

    await fs.writeFile(lockFile, '')
    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(flock.state.tried).toHaveLength(1)
    expect(flock.held()).toBe(false)
  })

  it('says under --check that an update is running while another run holds the lock, before any marker', async () => {
    const { dependencies, output, hostRoot, flock } = await setUp()
    const updater = await holdLock(hostRoot, flock)

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(6)

    expect(output.stderr).toContain(
      'Another OpenWaggle install or update is changing the Session Host right now',
    )
    closeSync(updater)
    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
  })

  it('says under --check that an update is running while it holds the lock after writing its marker, not that one was interrupted', async () => {
    const { dependencies, output, hostRoot, flock } = await setUp()
    await fs.cp(path.join(hostRoot, '1.0.0'), path.join(hostRoot, '1.1.0'), { recursive: true })
    await fs.rm(path.join(hostRoot, 'current'))
    await fs.symlink('1.1.0', path.join(hostRoot, 'current'))
    await fs.writeFile(
      path.join(hostRoot, PENDING_UPDATE_FILE_NAME),
      JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '1.1.0' }),
    )
    const updater = await holdLock(hostRoot, flock)

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(6)
    expect(output.stderr).toContain(
      'Another OpenWaggle install or update is changing the Session Host right now',
    )
    expect(output.stderr).not.toContain('stopped before its Session Host answered')

    closeSync(updater)
    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(6)
    expect(output.stderr).toContain('stopped before its Session Host answered')
  })

  it('reads only flock -E 75 as busy, and flock failing on its own (1) as a failure', () => {
    expect(flockOutcome(0)).toBe('held')
    expect(flockOutcome(75)).toBe('busy')
    expect(flockOutcome(1)).toEqual({ failure: 'flock -n exited with status 1' })
    expect(flockOutcome(64)).toEqual({ failure: 'flock -n exited with status 64' })
  })

  it('fails --check with status 1 when it cannot try the lock, rather than call it free', async () => {
    const { dependencies, output, hostRoot, flock } = await setUp()
    const lockFile = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)
    await fs.writeFile(lockFile, '')
    flock.state.outcome = { failure: 'the flock command (util-linux) is not installed' }

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(1)

    expect(output.stderr).toContain(
      `Could not check the update lock ${lockFile}: the flock command (util-linux) is not installed`,
    )
  })
})

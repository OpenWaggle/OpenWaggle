import { existsSync, readdirSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import {
  processIsAlive,
  UNREADABLE_LOCK_GRACE_MS,
  UPDATE_LOCK_DIRECTORY_NAME,
  UPDATE_LOCK_OWNER_FILE_NAME,
} from '../standalone-update-lock'
import { PENDING_UPDATE_FILE_NAME } from '../standalone-update-pending'
import { BOOT_ID, setUp, writeProcStart } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

const SECONDS = 1_000
const DEAD_PID = 4242
/** Above Linux's largest PID (2^22) and macOS's (99,999), so no process has it. */
const NO_SUCH_PID = 4_194_305

function owner(pid: number, start: string, boot = BOOT_ID) {
  return `pid=${String(pid)}\nstart=${start}\nboot=${boot}\n`
}

async function lockHeldBy(hostRoot: string, content: string | undefined) {
  const directory = path.join(hostRoot, UPDATE_LOCK_DIRECTORY_NAME)
  await fs.mkdir(directory)
  if (content !== undefined) {
    await fs.writeFile(path.join(directory, UPDATE_LOCK_OWNER_FILE_NAME), content)
  }
  return directory
}

function ageBy(file: string, ms: number) {
  const time = (Date.now() - ms) / SECONDS
  utimesSync(file, time, time)
}

describe('the standalone update lock (ADR 0095)', () => {
  it('refuses a second run while the first holds the lock, and the sweep leaves the lock alone', async () => {
    const { dependencies, output, hostRoot, livePids, procRoot, current } = await setUp()
    const directory = path.join(hostRoot, UPDATE_LOCK_DIRECTORY_NAME)
    const { promise: stopping, resolve: letFirstStop } = Promise.withResolvers<void>()
    const ownerDuringStop: string[] = []
    const first = runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      stopHost: async (options) => {
        ownerDuringStop.push(await fs.readFile(path.join(directory, 'owner'), 'utf8'))
        await stopping
        return dependencies.stopHost(options)
      },
    })
    await vi.waitFor(() => expect(ownerDuringStop).toEqual([owner(1, '100')]))
    livePids.add(2)
    await writeProcStart(procRoot, 2, '200')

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
    expect(existsSync(directory)).toBe(false)
  })

  it.each([
    ['whose process has exited', owner(DEAD_PID, '50')],
    ['whose PID a process started later now has', owner(2, '50')],
    ['from an earlier boot', owner(2, '200', 'boot-0')],
  ])('takes over a lock %s', async (_case, content) => {
    const { dependencies, hostRoot, livePids, procRoot, current } = await setUp()
    livePids.add(2)
    await writeProcStart(procRoot, 2, '200')
    const directory = await lockHeldBy(hostRoot, content)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(await current()).toBe('1.1.0')
    expect(existsSync(directory)).toBe(false)
  })

  it('refuses while the process the lock names runs, from the same start and boot', async () => {
    const { dependencies, output, hostRoot, livePids, procRoot, current } = await setUp()
    livePids.add(2)
    await writeProcStart(procRoot, 2, '200')
    await lockHeldBy(hostRoot, owner(2, '200'))

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)

    expect(output.stderr).toContain('OpenWaggle process 2 is installing or updating')
    expect(await current()).toBe('1.0.0')
  })

  it('treats a lock without a readable owner as one being written, then as stale after the grace', async () => {
    const { dependencies, output, hostRoot, current } = await setUp()
    const directory = await lockHeldBy(hostRoot, undefined)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)
    expect(output.stderr).toContain('Another OpenWaggle install or update is installing')

    ageBy(directory, UNREADABLE_LOCK_GRACE_MS + SECONDS)
    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)
    expect(await current()).toBe('1.1.0')
    expect(existsSync(directory)).toBe(false)
  })

  it('takes over a lock whose owner file is garbled once that file is older than the grace', async () => {
    const { dependencies, hostRoot, current } = await setUp()
    const directory = await lockHeldBy(hostRoot, 'pid=\n')
    ageBy(path.join(directory, UPDATE_LOCK_OWNER_FILE_NAME), UNREADABLE_LOCK_GRACE_MS + SECONDS)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(await current()).toBe('1.1.0')
  })

  it('gives the lock back when another run took the stale lock over after this one read it', async () => {
    const { dependencies, output, hostRoot, livePids, procRoot, current } = await setUp()
    await writeProcStart(procRoot, 2, '200')
    const directory = await lockHeldBy(hostRoot, owner(DEAD_PID, '50'))
    const ownerFile = path.join(directory, UPDATE_LOCK_OWNER_FILE_NAME)
    let raced = false
    const isAlive = (pid: number) => {
      if (pid === DEAD_PID && !raced) {
        // Process 2 claims the stale owner file, removes it and writes its own, all between this
        // run reading the stale owner and claiming it.
        raced = true
        renameSync(ownerFile, `${ownerFile}.claim-2`)
        writeFileSync(ownerFile, owner(2, '200'), { flag: 'wx' })
        livePids.add(2)
        void fs.rm(`${ownerFile}.claim-2`)
      }
      return livePids.has(pid)
    }

    const exitCode = await runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      lockProcess: { ...dependencies.lockProcess, isAlive },
    })

    expect(exitCode).toBe(6)
    expect(output.stderr).toContain('OpenWaggle process 2 is installing or updating')
    expect(await fs.readFile(ownerFile, 'utf8')).toBe(owner(2, '200'))
    expect(readdirSync(directory).filter((name) => name.includes('.claim-'))).toEqual([])
    expect(await current()).toBe('1.0.0')
  })

  it('releases the lock when the update fails, and --check never takes it', async () => {
    const { dependencies, hostRoot, livePids, procRoot } = await setUp({ checksum: 'f'.repeat(64) })
    const directory = path.join(hostRoot, UPDATE_LOCK_DIRECTORY_NAME)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)
    expect(existsSync(directory)).toBe(false)

    livePids.add(2)
    await writeProcStart(procRoot, 2, '200')
    await lockHeldBy(hostRoot, owner(2, '200'))
    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(existsSync(directory)).toBe(true)
  })

  it('says under --check that an update is running, not that one was interrupted', async () => {
    const { dependencies, output, hostRoot, livePids, procRoot } = await setUp()
    await fs.cp(path.join(hostRoot, '1.0.0'), path.join(hostRoot, '1.1.0'), { recursive: true })
    await fs.rm(path.join(hostRoot, 'current'))
    await fs.symlink('1.1.0', path.join(hostRoot, 'current'))
    await fs.writeFile(
      path.join(hostRoot, PENDING_UPDATE_FILE_NAME),
      JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '1.1.0' }),
    )
    livePids.add(2)
    await writeProcStart(procRoot, 2, '200')
    await lockHeldBy(hostRoot, owner(2, '200'))

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(6)

    expect(output.stderr).toContain(
      'OpenWaggle process 2 is updating the Session Host to 1.1.0 right now',
    )
    expect(output.stderr).not.toContain('stopped before its Session Host answered')
  })

  it('counts a process of another account as running, and only a missing one as gone', async () => {
    expect(processIsAlive(1)).toBe(true)
    expect(processIsAlive(process.pid)).toBe(true)
    expect(processIsAlive(NO_SUCH_PID)).toBe(false)
  })
})

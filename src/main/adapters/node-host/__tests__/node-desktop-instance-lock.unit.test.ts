import { link, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import {
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { withLegacySessionWriterFence } from '../../../session-host/legacy-session-writer-fence'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  EMPTY_LOCK_GRACE_MS,
  HOST_WRITER_LOCK_FILE_NAME,
  makeNodeDesktopInstanceLock,
  OWNER_START_SLACK_MS,
} from '../node-desktop-instance-lock'

const LIVE_PID = 4242
const DEAD_PID = 9999

function lockFor(
  stateRoot: string,
  pid = LIVE_PID,
  platform: NodeJS.Platform = 'darwin',
  processStartedAt: (pid: number) => number | null = () => 0,
) {
  return Effect.runPromise(
    makeNodeDesktopInstanceLock({
      stateRoot,
      platform,
      hostname: 'ada-laptop',
      pid,
      isProcessAlive: (candidate) => candidate !== DEAD_PID,
      now: Date.now,
      processStartedAt: (candidate) => Effect.succeed(processStartedAt(candidate)),
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

/** A third Host's first move, now: an exclusive create of the lock's name, as `link` makes it. */
async function thirdCreatesLock(lockFile: string) {
  const own = `${lockFile}.third`
  await writeFile(own, '7777\n')
  try {
    await link(own, lockFile)
    return true
  } catch {
    return false
  } finally {
    await rm(own, { force: true })
  }
}

afterEach(restoreNodePlatformServices)

describe('the legacy writer lock outside Electron (ADR 0090)', () => {
  it('holds a lock file through the cutover and removes it after', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lock = await lockFor(stateRoot)
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)

    const seen = await withLegacySessionWriterFence(() => readFile(lockFile, 'utf8'), lock)

    expect(seen).toBe(`${String(LIVE_PID)}\n`)
    await expect(readFile(lockFile)).rejects.toThrow(/ENOENT/u)
  })

  it('refuses while a running desktop app holds Chromium singleton lock', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    await symlink('ada-laptop-1234', path.join(stateRoot, 'SingletonLock'))

    await expect(
      withLegacySessionWriterFence(async () => 'moved', await lockFor(stateRoot)),
    ).rejects.toThrow('Close the running OpenWaggle window')
  })

  it('takes over the singleton and the lock file of processes that are gone', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    await symlink(`ada-laptop-${String(DEAD_PID)}`, path.join(stateRoot, 'SingletonLock'))
    await writeFile(path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME), `${String(DEAD_PID)}\n`)

    await expect(
      withLegacySessionWriterFence(async () => 'moved', await lockFor(stateRoot)),
    ).resolves.toBe('moved')
  })

  it('refuses a second Host while the first holds the lock file', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const first = await lockFor(stateRoot)
    const second = await lockFor(stateRoot, LIVE_PID + 1)

    await withLegacySessionWriterFence(async () => {
      expect(await second.requestSingleInstanceLock()).toBe(false)
    }, first)
    expect(await second.requestSingleInstanceLock()).toBe(true)
    await second.releaseSingleInstanceLock()
  })

  it('writes the owner in full before the lock file exists, and leaves no temporary file', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lock = await lockFor(stateRoot)

    expect(await lock.requestSingleInstanceLock()).toBe(true)

    expect(await readdir(stateRoot)).toEqual([HOST_WRITER_LOCK_FILE_NAME])
    expect(await readFile(path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME), 'utf8')).toBe(
      `${String(LIVE_PID)}\n`,
    )
    await lock.releaseSingleInstanceLock()
  })

  it('counts an empty lock file as held while it may still be written, then as stale', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, '')
    const lock = await lockFor(stateRoot)

    expect(await lock.requestSingleInstanceLock()).toBe(false)

    const old = new Date(Date.now() - EMPTY_LOCK_GRACE_MS - 1_000)
    await utimes(lockFile, old, old)
    expect(await lock.requestSingleInstanceLock()).toBe(true)
    await lock.releaseSingleInstanceLock()
  })

  it('leaves the lock a Host took over in between to it, instead of removing a live lock', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(DEAD_PID)}\n`)
    const first = await lockFor(stateRoot, LIVE_PID)
    let firstTookOver = false
    // The second Host reads the dead owner; the first takes the lock over before it acts.
    installFileSystemOverrides((node) => ({
      readFileString: (file, encoding) =>
        Effect.tap(node.readFileString(file, encoding), () =>
          firstTookOver
            ? Effect.void
            : Effect.promise(async () => {
                firstTookOver = true
                expect(await first.requestSingleInstanceLock()).toBe(true)
              }),
        ),
    }))
    const second = await lockFor(stateRoot, LIVE_PID + 1)

    expect(await second.requestSingleInstanceLock()).toBe(false)

    expect(await readFile(lockFile, 'utf8')).toBe(`${String(LIVE_PID)}\n`)
    restoreNodePlatformServices()
    await first.releaseSingleInstanceLock()
  })

  // PR #640 review: a dead Host's process id reused by another process kept the lock forever.
  it('takes over a lock whose live process id started after the lock was written', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(LIVE_PID + 1)}\n`)
    const written = new Date(Date.now() - 3_600_000)
    await utimes(lockFile, written, written)
    const reused = await lockFor(stateRoot, LIVE_PID, 'darwin', () => Date.now())

    expect(await reused.requestSingleInstanceLock()).toBe(true)

    expect(await readFile(lockFile, 'utf8')).toBe(`${String(LIVE_PID)}\n`)
    await reused.releaseSingleInstanceLock()
  })

  // PR #640 review: a container's Host restarted as pid 1 found a lock naming pid 1, alive.
  it('takes over a lock naming its own process id, which an earlier process left', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(LIVE_PID)}\n`)
    const restarted = await lockFor(stateRoot, LIVE_PID, 'darwin', () => null)

    expect(await restarted.requestSingleInstanceLock()).toBe(true)
    await restarted.releaseSingleInstanceLock()
    await expect(readFile(lockFile)).rejects.toThrow(/ENOENT/u)
  })

  it.each([
    ['started before the lock was written', () => Date.now() - 7_200_000],
    ['started within the slack after it', () => Date.now() - 3_600_000 + OWNER_START_SLACK_MS / 2],
    ['whose start cannot be read', () => null],
  ])('keeps the lock of a live process %s', async (_case, startedAt) => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(LIVE_PID + 1)}\n`)
    const written = new Date(Date.now() - 3_600_000)
    await utimes(lockFile, written, written)

    const second = await lockFor(stateRoot, LIVE_PID, 'darwin', startedAt)

    expect(await second.requestSingleInstanceLock()).toBe(false)
    expect(await readFile(lockFile, 'utf8')).toBe(`${String(LIVE_PID + 1)}\n`)
  })

  // PR #640 review: moving the stale lock aside left its name free, and a third Host created it
  // there while the Host that moved it found a live lock and put it back.
  it('never lets a third Host in while a stale lock is taken over', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(DEAD_PID)}\n`)
    const first = await lockFor(stateRoot, LIVE_PID)
    const third = await lockFor(stateRoot, LIVE_PID + 2)
    let firstTookOver = false
    let thirdGot: boolean | undefined
    // The second Host reads the dead owner; the first takes the lock over before it acts, and the
    // third tries as soon as the second touches the lock's name.
    installFileSystemOverrides((node) => ({
      readFileString: (file, encoding) =>
        Effect.tap(node.readFileString(file, encoding), () =>
          file !== lockFile || firstTookOver
            ? Effect.void
            : Effect.promise(async () => {
                firstTookOver = true
                expect(await first.requestSingleInstanceLock()).toBe(true)
              }),
        ),
      rename: (from, to) =>
        Effect.andThen(
          (from !== lockFile && to !== lockFile) || thirdGot !== undefined
            ? Effect.void
            : Effect.promise(async () => {
                thirdGot = await third.requestSingleInstanceLock()
              }),
          node.rename(from, to),
        ),
    }))
    const second = await lockFor(stateRoot, LIVE_PID + 1)

    expect(await second.requestSingleInstanceLock()).toBe(false)
    restoreNodePlatformServices()

    expect(thirdGot ?? (await third.requestSingleInstanceLock())).toBe(false)
    expect(await readFile(lockFile, 'utf8')).toBe(`${String(LIVE_PID)}\n`)
    expect((await readdir(stateRoot)).sort()).toEqual([HOST_WRITER_LOCK_FILE_NAME])
    await first.releaseSingleInstanceLock()
  })

  // PR #640 review 2: the takeover must replace the stale lock in one step; removing it first
  // left its name free, and a third Host created it before the rename put the second's over it.
  it("never frees the lock's name while it replaces a stale lock", async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(DEAD_PID)}\n`)
    const thirdCreated: boolean[] = []
    // Just before each rename of the lock's name, a third Host makes its first move.
    installFileSystemOverrides((node) => ({
      rename: (from, to) =>
        Effect.andThen(
          from !== lockFile && to !== lockFile
            ? Effect.void
            : Effect.promise(async () => {
                thirdCreated.push(await thirdCreatesLock(lockFile))
              }),
          node.rename(from, to),
        ),
    }))
    const second = await lockFor(stateRoot, LIVE_PID + 1)

    expect(await second.requestSingleInstanceLock()).toBe(true)

    expect(thirdCreated).toEqual([false])
    expect(await readFile(lockFile, 'utf8')).toBe(`${String(LIVE_PID + 1)}\n`)
    expect(await readdir(stateRoot)).toEqual([HOST_WRITER_LOCK_FILE_NAME])
    restoreNodePlatformServices()
    await second.releaseSingleInstanceLock()
  })

  // PR #640 review 2: a takeover lock a crash left refused every Host start for its 10 s, since a
  // Host gave up after about a second; it now waits until that lock is stale and removed.
  it('waits out a takeover lock a crashed Host left, then takes the stale lock over', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    await writeFile(lockFile, `${String(DEAD_PID)}\n`)
    await writeFile(`${lockFile}.takeover`, '9999:crashed')
    // A clock that runs 50 ms ahead at each read, so the 10 s pass in a few hundred reads.
    let clock = Date.now()
    const lock = await Effect.runPromise(
      makeNodeDesktopInstanceLock({
        stateRoot,
        platform: 'darwin',
        hostname: 'ada-laptop',
        pid: LIVE_PID,
        isProcessAlive: (candidate) => candidate !== DEAD_PID,
        now: () => (clock += 50),
        processStartedAt: () => Effect.succeed(0),
      }).pipe(Effect.provide(PlatformServicesLive)),
    )

    expect(await lock.requestSingleInstanceLock()).toBe(true)

    expect(await readdir(stateRoot)).toEqual([HOST_WRITER_LOCK_FILE_NAME])
    await lock.releaseSingleInstanceLock()
  })

  // PR #640 review 2: a lock naming this process counted as left by an earlier one, so a second
  // lock in the same process took over a lock the first held.
  it('refuses a second lock in the same process while the first holds the lock file', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const first = await lockFor(stateRoot, LIVE_PID)
    const second = await lockFor(stateRoot, LIVE_PID)

    expect(await first.requestSingleInstanceLock()).toBe(true)
    expect(await second.requestSingleInstanceLock()).toBe(false)
    expect(await readFile(path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME), 'utf8')).toBe(
      `${String(LIVE_PID)}\n`,
    )

    await first.releaseSingleInstanceLock()
    expect(await second.requestSingleInstanceLock()).toBe(true)
    await second.releaseSingleInstanceLock()
  })

  it('refuses on Windows when Chromium lockfile cannot be removed for any reason', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lockfile = path.join(stateRoot, 'lockfile')
    await writeFile(lockfile, '')
    installFileSystemOverrides((node) => ({
      remove: (file, options) =>
        file === lockfile
          ? Effect.fail(
              fileSystemFailure('PermissionDenied', 'remove', { path: file, code: 'EPERM' }),
            )
          : node.remove(file, options),
    }))

    expect(await (await lockFor(stateRoot, LIVE_PID, 'win32')).requestSingleInstanceLock()).toBe(
      false,
    )
  })
})

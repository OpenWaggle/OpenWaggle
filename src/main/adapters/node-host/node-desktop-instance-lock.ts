import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import type { HostInstanceLockShape } from '../../host-shell/instance-lock'
import { isAlreadyExists, isNotFound } from '../../platform/platform-file-errors'
import { replaceLockFile, TAKEOVER_LOCK_STALE_MS, withTakeoverLock } from '../stale-lock-takeover'

/** OpenWaggle's own lock file in the Host state root, holding the owner's process id. */
export const HOST_WRITER_LOCK_FILE_NAME = 'legacy-session-writer.lock'
/** Chromium's process singleton on macOS and Linux: a symbolic link to `<hostname>-<pid>`. */
const CHROMIUM_SINGLETON_LOCK = 'SingletonLock'
/** Chromium's process singleton on Windows: a file the running app keeps open. */
const CHROMIUM_WINDOWS_LOCKFILE = 'lockfile'
const PID_RADIX = 10
const OWNER_FILE_MODE = 0o600
/** How long a lock file that names no process counts as being written, before it is stale. */
export const EMPTY_LOCK_GRACE_MS = 10_000
/**
 * How much later than its lock file a live owner may seem to have started and still be the
 * writer. The owner starts before it writes the lock, but `ps` gives whole seconds and Linux
 * derives the start from the boot clock, which a wall clock step moves: a minute keeps a running
 * Host from reading as a reused id, and only a process id reused within a minute of a lock still
 * blocks, until that process ends.
 */
export const OWNER_START_SLACK_MS = 60_000
/**
 * How long a Host waits while another takes the stale lock over: past the age at which a takeover
 * lock a crash left is removed, so such a lock delays a start instead of refusing it.
 */
const TAKEOVER_WAIT_MS = TAKEOVER_LOCK_STALE_MS + 2_000
const TAKEOVER_RETRY_MS = 20

/**
 * The lock files a lock of this process holds. A lock file naming this process is stale unless one
 * of them is it: a second lock in the same process must not take over the first's.
 */
const locksHeldInProcess = new Set<string>()

export interface DesktopInstanceLockInput {
  readonly stateRoot: string
  readonly platform: NodeJS.Platform
  readonly hostname: string
  readonly pid: number
  /** `process.kill(pid, 0)` without the throw: whether a process id is alive. */
  readonly isProcessAlive: (pid: number) => boolean
  /** The time in epoch ms, for an empty lock file's grace. */
  readonly now: () => number
  /** When a live process started, in epoch ms; `null` when that cannot be read. */
  readonly processStartedAt: (pid: number) => Effect.Effect<number | null>
}

/**
 * Whether a running desktop app holds Chromium's process singleton in the state root: the lock
 * below refuses then, and a command of the standalone build asks it before an update stop.
 */
export const desktopAppHoldsSingleton = (
  input: Pick<DesktopInstanceLockInput, 'stateRoot' | 'platform' | 'hostname' | 'isProcessAlive'>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (input.platform === 'win32') {
      const lockfile = path.join(input.stateRoot, CHROMIUM_WINDOWS_LOCKFILE)
      if (!(yield* fs.exists(lockfile))) return false
      // The running app keeps it open without sharing, so removing it fails (busy, or
      // permission denied): any failure but a lockfile gone meanwhile counts as held.
      return yield* fs.remove(lockfile).pipe(
        Effect.as(false),
        Effect.catch((error) => Effect.succeed(!isNotFound(error))),
      )
    }
    const target = yield* fs
      .readLink(path.join(input.stateRoot, CHROMIUM_SINGLETON_LOCK))
      .pipe(Effect.catchIf(isNotFound, () => Effect.succeed(null)))
    if (target === null) return false
    const separator = target.lastIndexOf('-')
    const owner = Number.parseInt(target.slice(separator + 1), PID_RADIX)
    if (target.slice(0, separator) !== input.hostname || !Number.isInteger(owner)) return true
    return input.isProcessAlive(owner)
  })

/**
 * The lock the legacy Session writer fence takes outside Electron (ADR 0090). Electron's
 * single-instance lock is Chromium's process singleton, which a process outside Electron cannot
 * take; this adapter reads it instead, and refuses while a running desktop app holds it, since
 * only a desktop app writes the legacy store. It then holds a lock file of its own in the state
 * root so a second Host outside Electron is refused too; a lock file whose process is gone is
 * taken over, as is one whose process id is alive but started after the lock was written: a
 * process that reused a dead Host's id.
 */
export const makeNodeDesktopInstanceLock = (input: DesktopInstanceLockInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const lockPath = path.join(input.stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    let held = false

    /**
     * The owner a lock file names, or what keeps it: `null` when there is none, `held` when it
     * names no process yet was written within the grace (a writer of an older build, between its
     * create and its write), `stale` when it names none and is older. A named process comes with
     * when the lock was written.
     */
    const ownerOf = (file: string) =>
      Effect.gen(function* () {
        const text = yield* fs.readFileString(file)
        const owner = Number.parseInt(text.trim(), PID_RADIX)
        const written = Option.getOrUndefined((yield* fs.stat(file)).mtime)?.getTime() ?? 0
        if (Number.isInteger(owner) && owner > 0) {
          return { kind: 'process' as const, pid: owner, written }
        }
        return input.now() - written < EMPTY_LOCK_GRACE_MS
          ? { kind: 'held' as const }
          : { kind: 'stale' as const }
      }).pipe(Effect.catchIf(isNotFound, () => Effect.succeed(null)))

    /**
     * Whether a lock's owner still holds it. A live process id that started well after the lock
     * was written is another process that reused it; one whose start cannot be read still holds
     * it, so a failed reading never lets two Hosts write. A lock naming this process is live when
     * another lock in this process holds it; else an earlier process with the same id left it: a
     * container's Host restarted as pid 1 finds its own.
     */
    const isLive = (owner: Effect.Success<ReturnType<typeof ownerOf>>) =>
      Effect.gen(function* () {
        if (owner === null || owner.kind === 'stale') return false
        if (owner.kind === 'held') return true
        if (owner.pid === input.pid) return locksHeldInProcess.has(lockPath)
        if (!input.isProcessAlive(owner.pid)) return false
        const started = yield* input.processStartedAt(owner.pid)
        return started === null || started <= owner.written + OWNER_START_SLACK_MS
      })

    /**
     * Creates the lock file holding this process's id, or answers false when one exists. The id
     * is written to a file of its own and synced, then linked into place, so the lock file never
     * exists without it.
     */
    const createLockFile = Effect.gen(function* () {
      const temporary = `${lockPath}.${globalThis.crypto.randomUUID()}.tmp`
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(temporary, { flag: 'wx', mode: OWNER_FILE_MODE })
          yield* file.writeAll(new TextEncoder().encode(`${String(input.pid)}\n`))
          yield* file.sync
        }),
      ).pipe(
        Effect.andThen(fs.link(temporary, lockPath)),
        Effect.as(true),
        Effect.catchIf(isAlreadyExists, () => Effect.succeed(false)),
        Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)),
      )
    })

    /**
     * Takes over a lock file whose owner is gone, under the takeover lock (`stale-lock-takeover.ts`):
     * judged again, then replaced in one step, or created if gone. Another takeover is waited for,
     * and a takeover lock a crash left until it is stale and removed.
     */
    const takeOverStaleLock = Effect.gen(function* () {
      const deadline = input.now() + TAKEOVER_WAIT_MS
      while (true) {
        const outcome = yield* withTakeoverLock(
          fs,
          lockPath,
          input.now,
          Effect.gen(function* () {
            const owner = yield* ownerOf(lockPath)
            if (owner === null) return yield* createLockFile
            if (yield* isLive(owner)) return false
            yield* replaceLockFile(fs, lockPath, `${String(input.pid)}\n`)
            return true
          }),
        )
        if (Option.isSome(outcome)) return outcome.value
        if (input.now() >= deadline) return false
        yield* Effect.sleep(TAKEOVER_RETRY_MS)
      }
    })

    const hold = () => {
      held = true
      locksHeldInProcess.add(lockPath)
    }

    const request = Effect.gen(function* () {
      if (held) return true
      if (yield* desktopAppHoldsSingleton(input)) return false
      yield* fs.makeDirectory(input.stateRoot, { recursive: true })
      if (yield* createLockFile) {
        hold()
        return true
      }
      if (yield* isLive(yield* ownerOf(lockPath))) return false
      if (yield* takeOverStaleLock) hold()
      return held
    })

    const release = Effect.gen(function* () {
      if (!held) return
      held = false
      locksHeldInProcess.delete(lockPath)
      const owner = yield* ownerOf(lockPath)
      if (owner?.kind === 'process' && owner.pid === input.pid) {
        yield* fs.remove(lockPath).pipe(Effect.catchIf(isNotFound, () => Effect.void))
      }
    })

    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    const run = <A>(effect: Effect.Effect<A, PlatformError, FileSystem.FileSystem | Path.Path>) =>
      Effect.runPromise(effect.pipe(Effect.provide(services)))
    const lock: HostInstanceLockShape = {
      hasSingleInstanceLock: () => held,
      requestSingleInstanceLock: () => run(request),
      releaseSingleInstanceLock: () => run(release),
    }
    return lock
  })

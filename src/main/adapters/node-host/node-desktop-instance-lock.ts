import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import type { HostInstanceLockShape } from '../../host-shell/instance-lock'
import { isAlreadyExists, isNotFound } from '../../platform/platform-file-errors'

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

export interface DesktopInstanceLockInput {
  readonly stateRoot: string
  readonly platform: NodeJS.Platform
  readonly hostname: string
  readonly pid: number
  /** `process.kill(pid, 0)` without the throw: whether a process id is alive. */
  readonly isProcessAlive: (pid: number) => boolean
  /** The time in epoch ms, for an empty lock file's grace. */
  readonly now: () => number
}

/**
 * The lock the legacy Session writer fence takes outside Electron (ADR 0090). Electron's
 * single-instance lock is Chromium's process singleton, which a process outside Electron cannot
 * take; this adapter reads it instead, and refuses while a running desktop app holds it, since
 * only a desktop app writes the legacy store. It then holds a lock file of its own in the state
 * root so a second Host outside Electron is refused too; a lock file whose process is gone is
 * taken over.
 */
export const makeNodeDesktopInstanceLock = (input: DesktopInstanceLockInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const lockPath = path.join(input.stateRoot, HOST_WRITER_LOCK_FILE_NAME)
    let held = false

    const desktopAppHoldsSingleton = Effect.gen(function* () {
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
     * The owner a lock file names, or what keeps it: `null` when there is none, `held` when it
     * names no process yet was written within the grace (a writer of an older build, between its
     * create and its write), `stale` when it names none and is older.
     */
    const ownerOf = (file: string) =>
      Effect.gen(function* () {
        const text = yield* fs.readFileString(file)
        const owner = Number.parseInt(text.trim(), PID_RADIX)
        if (Number.isInteger(owner) && owner > 0) return { kind: 'process' as const, pid: owner }
        const modified = Option.getOrUndefined((yield* fs.stat(file)).mtime)?.getTime() ?? 0
        return input.now() - modified < EMPTY_LOCK_GRACE_MS
          ? { kind: 'held' as const }
          : { kind: 'stale' as const }
      }).pipe(Effect.catchIf(isNotFound, () => Effect.succeed(null)))

    const isLive = (owner: Effect.Success<ReturnType<typeof ownerOf>>) =>
      owner !== null &&
      (owner.kind === 'held' || (owner.kind === 'process' && input.isProcessAlive(owner.pid)))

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
     * Takes over a lock file whose owner is gone. It is renamed to a name of its own first, so of
     * two Hosts that judged it stale only one gets it; the one that did checks that what it moved
     * is still the stale lock, and puts back a live one a third Host created in between.
     */
    const takeOverStaleLock = Effect.gen(function* () {
      const moved = `${lockPath}.${globalThis.crypto.randomUUID()}.stale`
      const took = yield* fs.rename(lockPath, moved).pipe(
        Effect.as(true),
        Effect.catchIf(isNotFound, () => Effect.succeed(false)),
      )
      if (took && isLive(yield* ownerOf(moved))) {
        yield* fs.link(moved, lockPath).pipe(Effect.catchIf(isAlreadyExists, () => Effect.void))
        yield* fs.remove(moved).pipe(Effect.ignore)
        return false
      }
      if (took) yield* fs.remove(moved).pipe(Effect.ignore)
      return yield* createLockFile
    })

    const request = Effect.gen(function* () {
      if (held) return true
      if (yield* desktopAppHoldsSingleton) return false
      yield* fs.makeDirectory(input.stateRoot, { recursive: true })
      if (yield* createLockFile) {
        held = true
        return true
      }
      if (isLive(yield* ownerOf(lockPath))) return false
      held = yield* takeOverStaleLock
      return held
    })

    const release = Effect.gen(function* () {
      if (!held) return
      held = false
      const owner = yield* ownerOf(lockPath)
      if (owner?.kind === 'process' && owner.pid === input.pid) {
        yield* fs.remove(lockPath).pipe(Effect.catchIf(isNotFound, () => Effect.void))
      }
    })

    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    const run = <A>(effect: Effect.Effect<A, PlatformError>) =>
      Effect.runPromise(effect.pipe(Effect.provide(services)))
    const lock: HostInstanceLockShape = {
      hasSingleInstanceLock: () => held,
      requestSingleInstanceLock: () => run(request),
      releaseSingleInstanceLock: () => run(release),
    }
    return lock
  })

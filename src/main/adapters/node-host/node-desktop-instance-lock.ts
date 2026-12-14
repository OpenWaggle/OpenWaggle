import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import type { HostInstanceLockShape } from '../../host-shell/instance-lock'

/** OpenWaggle's own lock file in the Host state root, holding the owner's process id. */
export const HOST_WRITER_LOCK_FILE_NAME = 'legacy-session-writer.lock'
/** Chromium's process singleton on macOS and Linux: a symbolic link to `<hostname>-<pid>`. */
const CHROMIUM_SINGLETON_LOCK = 'SingletonLock'
/** Chromium's process singleton on Windows: a file the running app keeps open. */
const CHROMIUM_WINDOWS_LOCKFILE = 'lockfile'
const PID_RADIX = 10
const OWNER_FILE_MODE = 0o600

export interface DesktopInstanceLockInput {
  readonly stateRoot: string
  readonly platform: NodeJS.Platform
  readonly hostname: string
  readonly pid: number
  /** `process.kill(pid, 0)` without the throw: whether a process id is alive. */
  readonly isProcessAlive: (pid: number) => boolean
}

function isNotFound(error: PlatformError) {
  return error.reason._tag === 'NotFound'
}

/**
 * The lock the legacy Session writer fence takes outside Electron (ADR 0084). Electron's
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
        // The running app keeps it open without sharing; removing it then fails as busy.
        return yield* fs.remove(lockfile).pipe(
          Effect.as(false),
          Effect.catch((error) => Effect.succeed(error.reason._tag === 'Busy')),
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

    const lockOwner = fs.readFileString(lockPath).pipe(
      Effect.map((text) => Number.parseInt(text.trim(), PID_RADIX)),
      Effect.catchIf(isNotFound, () => Effect.succeed(null)),
    )

    const createLockFile = fs
      .writeFileString(lockPath, `${String(input.pid)}\n`, { flag: 'wx', mode: OWNER_FILE_MODE })
      .pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === 'AlreadyExists',
          () => Effect.succeed(false),
        ),
      )

    const request = Effect.gen(function* () {
      if (held) return true
      if (yield* desktopAppHoldsSingleton) return false
      yield* fs.makeDirectory(input.stateRoot, { recursive: true })
      if (yield* createLockFile) {
        held = true
        return true
      }
      const owner = yield* lockOwner
      if (owner !== null && Number.isInteger(owner) && input.isProcessAlive(owner)) return false
      // The owner is gone: its lock file is taken over, once.
      yield* fs.remove(lockPath).pipe(Effect.catchIf(isNotFound, () => Effect.void))
      held = yield* createLockFile
      return held
    })

    const release = Effect.gen(function* () {
      if (!held) return
      held = false
      const owner = yield* lockOwner
      if (owner === input.pid) {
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

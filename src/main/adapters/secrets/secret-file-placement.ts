/**
 * Placing a new secret file under its final name without ever replacing one there, and without
 * the final name ever holding part of a file (ADR 0090). The Host key, `session-host/secrets/host-secret-key.bin`,
 * is made this way: a key under its name that is short or torn would lose every secret it sealed.
 */
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import { systemFailure } from '../../platform/file-system-in-system-words'
import { failureCode, isAlreadyExists } from '../../platform/platform-file-errors'
import { osPlatform } from '../platform/platform-info'
import {
  lockFileUnchanged,
  readLockFile,
  replaceLockFile,
  withTakeoverLock,
} from '../stale-lock-takeover'

/**
 * What a file system without hard links answers a link with (some network, FAT and FUSE file
 * systems, or a folder that spans two devices).
 */
const NO_HARD_LINK_CODES: ReadonlySet<string> = new Set(['EPERM', 'ENOTSUP', 'EXDEV'])
const PLACEMENT_LOCK_SUFFIX = '.lock'
const PLACEMENT_LOCK_FILE_MODE = 0o600
/**
 * A holder checks one name and renames one file while it holds the lock, so a lock this old was
 * left by a process that crashed or was killed holding it, and is taken over.
 */
export const PLACEMENT_LOCK_STALE_MS = 10_000
/** How often a process waiting for the lock tries again. */
const PLACEMENT_LOCK_RETRY_MS = 20

/** Whether a link failed because the file system has no hard links, not because the name is taken. */
export const linksUnsupported = (error: PlatformError) => {
  const code = failureCode(error)
  return code !== undefined && NO_HARD_LINK_CODES.has(code)
}

/**
 * Syncs `directory` after a file is renamed or linked into it, so the new name survives a crash
 * too. Windows cannot open a folder to sync it, and a file system that refuses to sync one still
 * has the file synced: either way the write stands.
 */
export const syncDirectory = (fs: FileSystem.FileSystem, directory: string) =>
  Effect.suspend(() =>
    osPlatform() === 'win32'
      ? Effect.void
      : Effect.scoped(
          fs.open(directory, { flag: 'r' }).pipe(Effect.flatMap((folder) => folder.sync)),
        ).pipe(Effect.ignore),
  )

/** Makes the lock file, holding `token`; false when another process holds it. */
const tryTakeLock = (fs: FileSystem.FileSystem, lockPath: string, token: string) =>
  Effect.gen(function* () {
    let created = false
    yield* Effect.scoped(
      Effect.gen(function* () {
        const file = yield* fs.open(lockPath, { flag: 'wx', mode: PLACEMENT_LOCK_FILE_MODE })
        created = true
        yield* file.writeAll(new TextEncoder().encode(token))
      }),
    ).pipe(Effect.onError(() => (created ? fs.remove(lockPath).pipe(Effect.ignore) : Effect.void)))
    return true
  }).pipe(Effect.catchIf(isAlreadyExists, () => Effect.succeed(false)))

/**
 * Waits for the lock beside `target` and takes it. One a crash left is taken over once it is
 * stale, under the takeover lock beside it (`stale-lock-takeover.ts`): taken only if it is still
 * the lock judged stale, and replaced in one step, so its name never goes missing and no other
 * writer creates it meanwhile.
 */
const acquireLock = (fs: FileSystem.FileSystem, lockPath: string, token: string) =>
  Effect.gen(function* () {
    while (true) {
      if (yield* tryTakeLock(fs, lockPath, token)) return
      const seen = yield* readLockFile(fs, lockPath)
      if (Option.isSome(seen) && Date.now() - seen.value.modifiedAt >= PLACEMENT_LOCK_STALE_MS) {
        const took = yield* withTakeoverLock(
          fs,
          lockPath,
          Date.now,
          Effect.gen(function* () {
            if (!(yield* lockFileUnchanged(fs, lockPath, seen.value))) return false
            yield* replaceLockFile(fs, lockPath, token)
            return true
          }),
        )
        if (Option.getOrElse(took, () => false)) return
      }
      yield* Effect.sleep(PLACEMENT_LOCK_RETRY_MS)
    }
  })

/** Removes the lock when it is still this process's own; a release never fails. */
const releaseLock = (fs: FileSystem.FileSystem, lockPath: string, token: string) =>
  readLockFile(fs, lockPath).pipe(
    Effect.flatMap((seen) =>
      Option.exists(seen, (lock) => lock.text === token) ? fs.remove(lockPath) : Effect.void,
    ),
    Effect.ignore,
  )

/**
 * Runs `use` while this process holds the lock file beside `target` (`<target>.lock`, created
 * exclusively). The lock holds `<pid>:<uuid>`, so a release removes only its own lock.
 */
const withPlacementLock = <A, E, R>(
  fs: FileSystem.FileSystem,
  target: string,
  use: Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    const lockPath = `${target}${PLACEMENT_LOCK_SUFFIX}`
    const token = `${String(process.pid)}:${globalThis.crypto.randomUUID()}`
    return Effect.uninterruptibleMask((restore) =>
      restore(acquireLock(fs, lockPath, token)).pipe(
        Effect.andThen(restore(use).pipe(Effect.ensuring(releaseLock(fs, lockPath, token)))),
      ),
    )
  })

/** What a link answers for a name that is taken, for a placement that found `target` there. */
const targetExists = (target: string) =>
  systemFailure({
    tag: 'AlreadyExists',
    code: 'EEXIST',
    description: 'file already exists',
    method: 'link',
    syscall: 'link',
    path: target,
  })

/**
 * Places `temporary`, a complete file already synced to disk, at `target`, failing with
 * `AlreadyExists` when `target` exists; it never replaces one. A link does that in one step. On a
 * file system without hard links the name is checked and the file renamed over the absent name
 * under a lock file beside it, so two processes never both place one: a rename alone would replace
 * another's. Either way `target` only ever names a whole file, which an exclusive create of
 * `target` itself would not: a crash in its write leaves a short or torn file under the name. The
 * caller syncs the folder after it (`syncDirectory`) and removes `temporary` when it is left.
 *
 * A lock file is chosen over a file format that recognises a torn file (a length and checksum):
 * the Host key would then have to be made again, which is safe only when no sealed file depends
 * on it, and the sealed files live in four stores. A crash while the lock is held leaves the lock,
 * which is taken over once it is `PLACEMENT_LOCK_STALE_MS` old (`acquireLock`), so it never blocks
 * for good.
 */
export const placeNewFile = (fs: FileSystem.FileSystem, temporary: string, target: string) =>
  fs.link(temporary, target).pipe(
    Effect.catchIf(linksUnsupported, () =>
      withPlacementLock(
        fs,
        target,
        Effect.gen(function* () {
          if (yield* fs.exists(target)) return yield* Effect.fail(targetExists(target))
          yield* fs.rename(temporary, target)
        }),
      ),
    ),
  )

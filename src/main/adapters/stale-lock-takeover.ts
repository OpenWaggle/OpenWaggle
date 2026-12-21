/**
 * Taking over a lock file whose holder is gone, for the Node Host's legacy writer lock and the
 * secret placement lock (ADR 0090), without a moment in which two processes hold it.
 *
 * A lock file judged stale is never moved or removed: a takeover runs under a second, short-lived
 * lock beside it (`<lock>.takeover`), judges the lock again there, and replaces it in one step by
 * renaming a file of its own over it. So the lock's name always exists while it is taken over, an
 * exclusive create of it keeps failing, and two processes that judged it stale take it over one
 * after the other: the second judges again, sees the first one's live lock, and leaves it. Moving
 * the lock aside first, as before, left its name free for an instant, and a third process could
 * create it there while the one that moved it put a live lock back or replaced the new one.
 *
 * The takeover lock is held for a check and a rename. One a crash left is removed once it is
 * `TAKEOVER_LOCK_STALE_MS` old, after it is read again unchanged; only a crash inside that short
 * hold, then two takeovers within the same instant after it, could still overlap.
 */
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { isAlreadyExists, isNotFound } from '../platform/platform-file-errors'

const TAKEOVER_SUFFIX = '.takeover'
const TAKEOVER_FILE_MODE = 0o600
/** A takeover lock this old was left by a process that crashed holding it. */
export const TAKEOVER_LOCK_STALE_MS = 10_000

/** A lock file as one process read it: what it holds and when it was written. */
export interface SeenLockFile {
  readonly text: string
  readonly modifiedAt: number
}

/** Reads `lockPath`; none when it does not exist. */
export const readLockFile = (fs: FileSystem.FileSystem, lockPath: string) =>
  Effect.gen(function* () {
    const info = yield* fs.stat(lockPath)
    const text = yield* fs.readFileString(lockPath)
    const seen: SeenLockFile = {
      text,
      modifiedAt: Option.getOrElse(info.mtime, () => new Date(0)).getTime(),
    }
    return Option.some(seen)
  }).pipe(Effect.catchIf(isNotFound, () => Effect.succeed(Option.none<SeenLockFile>())))

/** Whether `lockPath` still holds what `seen` read: the same text, written at the same time. */
export const lockFileUnchanged = (
  fs: FileSystem.FileSystem,
  lockPath: string,
  seen: SeenLockFile,
) =>
  readLockFile(fs, lockPath).pipe(
    Effect.map((now) =>
      Option.exists(now, (lock) => lock.text === seen.text && lock.modifiedAt === seen.modifiedAt),
    ),
  )

/** Creates `target` holding `text`, failing when it exists. */
const createExclusively = (fs: FileSystem.FileSystem, target: string, text: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(target, { flag: 'wx', mode: TAKEOVER_FILE_MODE })
      yield* file.writeAll(new TextEncoder().encode(text))
    }),
  )

/** A temporary file this module or a lock's own create writes beside `<lock>`: `<lock>.<uuid>.tmp`. */
const TEMPORARY_FILE = /^(.*)\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/u

/**
 * Removes the temporary files beside `lockPath` that a process killed between writing and placing
 * one left: those older than `TAKEOVER_LOCK_STALE_MS`, as no write in progress is that old. Run
 * under the takeover lock; a file that cannot be read or removed is left for the next takeover.
 */
const sweepLeftTemporaryFiles = (fs: FileSystem.FileSystem, lockPath: string, now: () => number) =>
  Effect.gen(function* () {
    const separator = Math.max(lockPath.lastIndexOf('/'), lockPath.lastIndexOf('\\'))
    const folder = lockPath.slice(0, separator)
    const lockName = lockPath.slice(separator + 1)
    for (const name of yield* fs.readDirectory(folder)) {
      if (TEMPORARY_FILE.exec(name)?.[1] !== lockName) continue
      const file = `${folder}${lockPath.charAt(separator)}${name}`
      const modified = Option.getOrElse((yield* fs.stat(file)).mtime, () => new Date(0)).getTime()
      if (now() - modified >= TAKEOVER_LOCK_STALE_MS) yield* fs.remove(file)
    }
  }).pipe(Effect.ignore)

/**
 * Runs `use` while this process holds the takeover lock beside `lockPath`, or answers none when
 * another process holds it (the caller tries again). It first removes the lock's temporary files a
 * killed process left (`sweepLeftTemporaryFiles`). A takeover lock a crash left is removed then,
 * once it is `TAKEOVER_LOCK_STALE_MS` old and still unchanged.
 */
export const withTakeoverLock = <A, E, R>(
  fs: FileSystem.FileSystem,
  lockPath: string,
  now: () => number,
  use: Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    const takeover = `${lockPath}${TAKEOVER_SUFFIX}`
    const token = `${String(process.pid)}:${globalThis.crypto.randomUUID()}`
    const release = readLockFile(fs, takeover).pipe(
      Effect.flatMap((seen) =>
        Option.exists(seen, (lock) => lock.text === token) ? fs.remove(takeover) : Effect.void,
      ),
      Effect.ignore,
    )
    const removeIfLeft = Effect.gen(function* () {
      const seen = yield* readLockFile(fs, takeover)
      if (Option.isNone(seen) || now() - seen.value.modifiedAt < TAKEOVER_LOCK_STALE_MS) return
      if (yield* lockFileUnchanged(fs, takeover, seen.value)) {
        yield* fs.remove(takeover).pipe(Effect.catchIf(isNotFound, () => Effect.void))
      }
    })
    return Effect.uninterruptibleMask((restore) =>
      createExclusively(fs, takeover, token).pipe(
        Effect.as(true),
        Effect.catchIf(isAlreadyExists, () => Effect.succeed(false)),
        Effect.flatMap((took) =>
          took
            ? sweepLeftTemporaryFiles(fs, lockPath, now).pipe(
                Effect.andThen(restore(use)),
                Effect.map(Option.some),
                Effect.ensuring(release),
              )
            : removeIfLeft.pipe(Effect.as(Option.none<A>())),
        ),
      ),
    )
  })

/**
 * Writes `text` to `filePath` in one step: a synced `<file>.<uuid>.tmp` renamed over it, so a
 * reader, or a process killed while it writes, never finds the file empty or half written. A
 * temporary file such a kill leaves is its owner's to sweep (`sweepLeftTemporaryFiles` for a lock).
 */
export const writeFileInOneStep = (fs: FileSystem.FileSystem, filePath: string, text: string) =>
  Effect.suspend(() => {
    const temporary = `${filePath}.${globalThis.crypto.randomUUID()}.tmp`
    return Effect.scoped(
      Effect.gen(function* () {
        const file = yield* fs.open(temporary, { flag: 'wx', mode: TAKEOVER_FILE_MODE })
        yield* file.writeAll(new TextEncoder().encode(text))
        yield* file.sync
      }),
    ).pipe(
      Effect.andThen(fs.rename(temporary, filePath)),
      Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)),
    )
  })

/**
 * Replaces the lock file at `lockPath` with one holding `text` in one step
 * (`writeFileInOneStep`), so the name never goes missing. Only under `withTakeoverLock`, after the
 * lock was judged stale there.
 */
export const replaceLockFile = (fs: FileSystem.FileSystem, lockPath: string, text: string) =>
  writeFileInOneStep(fs, lockPath, text)

/*
 * The file system work of the repository's mutation lock between processes
 * (`mutation-lock-file.ts`), on the platform services (ADR 0089): reading, making and removing
 * the lock file, and what the system said when it could not.
 *
 * A child script of the tests imports this file too, so its own imports name their files.
 */
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import type { PlatformError } from 'effect/PlatformError'
import {
  isNotFound,
  failureCode,
  failureMessage,
  withFileSystem,
} from '../../platform/platform-file-errors.ts'

const worked = () => true
const failed = () => false
export const done = () => null

/** Waits `milliseconds` on the platform's clock. */
export function pause(milliseconds: number) {
  return Effect.runPromise(Effect.sleep(milliseconds))
}

export function readText(file: string) {
  return withFileSystem((fs) => fs.readFileString(file, 'utf8'))
}

export function removeFile(file: string) {
  return withFileSystem((fs) => fs.remove(file, { force: true }))
}

/** The system's code and words for why the lock file could not be made, read or removed. */
export interface Failure {
  readonly code: string
  readonly reason: string
}

/** The system's code (`EEXIST`, `EMFILE`) and words for a failure. */
export function failureOf(error: unknown) {
  const ownCode = error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
  const code = failureCode(error) ?? (isNotFound(error) ? 'ENOENT' : ownCode)
  const failure: Failure = { code, reason: failureMessage(error) }
  return failure
}

/** A lock file that was made and could not be written. */
class LockNotWritten extends Data.TaggedError('LockNotWritten')<{
  readonly error: PlatformError
}> {}

/**
 * Makes the lock file with `content`, or says why not. A file that was made and could not be
 * written, on a full disk, is removed again: left empty it would be another process's to wait for.
 */
export async function createLock(lock: string, content: string) {
  const failure = await withFileSystem((fs) =>
    Effect.scoped(
      fs
        .open(lock, { flag: 'wx' })
        .pipe(
          Effect.flatMap((file) =>
            file
              .writeAll(new TextEncoder().encode(content))
              .pipe(Effect.mapError((error) => new LockNotWritten({ error }))),
          ),
        ),
    ),
  ).then(done, (error: unknown) => error)
  if (failure === null) return null
  if (!(failure instanceof LockNotWritten)) return failureOf(failure)
  await removeFile(lock).catch(() => undefined)
  return failureOf(failure.error)
}

/** Whether a file can be made in the lock's folder at all, under a name no one else uses. */
export async function canWriteBeside(lock: string) {
  const probe = `${lock}.${globalThis.crypto.randomUUID()}`
  const made = await withFileSystem((fs) => fs.writeFileString(probe, '', { flag: 'wx' })).then(
    worked,
    failed,
  )
  if (made) await removeFile(probe).catch(() => undefined)
  return made
}

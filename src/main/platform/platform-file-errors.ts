/**
 * What a platform file failure is and what a person reads for it (ADR 0089), in one place for all
 * of `src/main`. Effect's Node file system fails with a `PlatformError` whose reason's tag
 * (`NotFound`, `PermissionDenied`, `BadResource`…) stands for Node's `code`, and whose own message
 * (`NotFound: FileSystem.readFile (…)`) does not say why. Node's error is still there, as the
 * reason's cause, and the installed FileSystem copies its message and `code` onto every failure
 * (`file-system-in-system-words.ts`): a sentence a person reads quotes Node's words (`ENOENT: no
 * such file or directory, open '…'`). `failureMessage` and `failureCode` read the same off a
 * platform error built elsewhere (a test's double, a PlatformError made by hand).
 *
 * A child script of the Git tests imports this module (through `mutation-lock-file.ts`), so its own
 * imports name their files.
 */
import type * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { isPlatformError, type PlatformError, type SystemErrorTag } from 'effect/PlatformError'
import { ownCode, systemErrorOf } from './file-system-in-system-words.ts'
import { type PlatformServices, runPlatformEffect } from './platform-services.ts'

/**
 * The system's error code (`ELOOP`, `EXDEV`, `ENOTEMPTY`) under a platform error, or the error's
 * own `code`, for the callers that tell apart failures the reason's tag groups together
 * (`BadResource`, `Unknown`).
 */
export function failureCode(error: unknown) {
  return ownCode(systemErrorOf(error) ?? error)
}

/**
 * The words a person reads for a failure: under a platform error, the system's message as Node's
 * file system gave it; the error's message for any other value.
 */
export function failureMessage(error: unknown) {
  const systemError = systemErrorOf(error)
  if (systemError) return systemError.message
  return error instanceof Error ? error.message : String(error)
}

/** One FileSystem operation run from Promise code (`runPlatformEffect`). */
export function withFileSystem<A, E>(
  operation: (fs: FileSystem.FileSystem) => Effect.Effect<A, E, PlatformServices>,
) {
  return runPlatformEffect(FileSystem.FileSystem.use(operation))
}

/**
 * Whether `error` is a platform failure with one of the system reasons `tags`. Node's `ENOENT`
 * reads as `NotFound`, `EEXIST` as `AlreadyExists`, `EACCES` and `EPERM` as `PermissionDenied`,
 * `ENOTDIR`, `ELOOP` and `EISDIR` as `BadResource`, and `ENOTEMPTY` as `DirectoryNotEmpty`.
 */
export function isPlatformFailure(
  error: unknown,
  ...tags: readonly SystemErrorTag[]
): error is PlatformError {
  return isPlatformError(error) && tags.some((tag) => tag === error.reason._tag)
}

/** Whether nothing is at the path (`ENOENT`). */
export function isNotFound(error: unknown) {
  return isPlatformFailure(error, 'NotFound')
}

/** Whether something is already at the path (`EEXIST`). */
export function isAlreadyExists(error: unknown) {
  return isPlatformFailure(error, 'AlreadyExists')
}

/**
 * Whether the path is not there: it does not exist (`ENOENT`), or a part of it that should be a
 * folder is a file (`ENOTDIR`, which the platform reports as `BadResource`).
 */
export function isMissingPath(error: unknown) {
  return isNotFound(error) || failureCode(error) === 'ENOTDIR'
}

/**
 * A file's modification time in milliseconds, or 0 where the system records none. Effect reads it
 * from the nanosecond stat as a `Date`, so it is whole milliseconds where Node's `mtimeMs` keeps a
 * fraction: compare it only with values read the same way.
 */
export function fileModifiedMs(info: FileSystem.File.Info) {
  return Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() })
}

/** When a file was created, in milliseconds; its modification time where the system records none. */
export function fileCreatedMs(info: FileSystem.File.Info) {
  return Option.match(info.birthtime, {
    onNone: () => fileModifiedMs(info),
    onSome: (date) => date.getTime() || fileModifiedMs(info),
  })
}

/** A file's size in bytes, as a number. */
export function fileSizeBytes(info: FileSystem.File.Info) {
  return Number(info.size)
}

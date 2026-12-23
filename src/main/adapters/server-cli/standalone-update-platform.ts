import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { PlatformServicesLive } from '../../platform/platform-services'
import { processCredentials, temporaryDirectory } from '../platform/platform-info'

/** A folder only its owner can read, write or enter. */
export const PRIVATE_DIRECTORY_MODE = 0o700

/** Runs a file system Effect of `openwaggle update` on the installed platform services. */
export function runPlatform<A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) {
  return Effect.runPromise(effect.pipe(Effect.provide(PlatformServicesLive)))
}

/** Flushes a file, or a folder's entries, to disk with fsync. */
export function fsyncPath(fileOrFolder: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* Effect.scoped(
      Effect.flatMap(fs.open(fileOrFolder, { flag: 'r' }), (handle) => handle.sync),
    )
  })
}

/** What a file system that cannot fsync a folder answers: EINVAL, ENOTSUP or EISDIR. */
const FOLDER_SYNC_UNSUPPORTED = new Set(['EINVAL', 'ENOTSUP', 'EISDIR'])

/** Whether `error` says this file system cannot fsync a folder, rather than that the fsync failed. */
export function folderSyncUnsupported(error: unknown) {
  const cause: unknown =
    typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
  return typeof code === 'string' && FOLDER_SYNC_UNSUPPORTED.has(code)
}

/** Flushes a written file to disk; any failure fails the caller. */
export function syncFile(file: string) {
  return fsyncPath(file)
}

/**
 * Flushes a folder's entries, so a rename in it survives a power loss. A file system that cannot
 * fsync a folder leaves it to the system's own flush; any other failure fails the caller.
 */
export function syncFolder(folder: string) {
  return fsyncPath(folder).pipe(
    Effect.catch((error) =>
      folderSyncUnsupported(error) ? Effect.succeed(undefined) : Effect.fail(error),
    ),
  )
}

/** A private (0700) temporary folder for a download, made with `mkdtemp`. */
export function makePrivateTemporaryDirectory(prefix: string) {
  return runPlatform(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectory({ prefix })
      yield* fs.chmod(directory, PRIVATE_DIRECTORY_MODE)
      return directory
    }),
  )
}

/** Removes a folder and everything in it; a failure is left for the next update to tidy. */
export function removeDirectory(directory: string) {
  return runPlatform(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.remove(directory, { recursive: true, force: true })
    }),
  ).catch(() => undefined)
}

/** The prefix of the private folder each update downloads into. */
export const DOWNLOAD_FOLDER_PREFIX = 'openwaggle-update-download-'
/** Older than any download can run (15 minutes), so no live update's folder is this old. */
const STALE_DOWNLOAD_FOLDER_MS = 60 * 60 * 1_000

/**
 * Removes download folders an update left in the temporary folder when Ctrl-C or SIGTERM ended
 * it mid-download: this account's own `openwaggle-update-download-*` folders older than an hour.
 * A folder whose owner, or this process's account, is unknown is left alone. Returns their names.
 */
export function sweepStaleDownloadFolders(
  now: number,
  directory = temporaryDirectory(),
  /** Null where the system has no account ids (Windows). */
  uid: number | null = processCredentials()?.uid ?? null,
) {
  return runPlatform(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      if (uid === null) return []
      const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
      const removed: string[] = []
      for (const name of names.filter((entry) => entry.startsWith(DOWNLOAD_FOLDER_PREFIX))) {
        const folder = path.join(directory, name)
        // lstat: a link with this name is not a folder of ours.
        const info = yield* fs.lstat(folder).pipe(Effect.orElseSucceed(() => undefined))
        if (info?.type !== 'Directory') continue
        if (info.uid._tag !== 'Some' || info.uid.value !== uid) continue
        const modified = info.mtime._tag === 'Some' ? info.mtime.value.getTime() : now
        if (now - modified < STALE_DOWNLOAD_FOLDER_MS) continue
        yield* fs.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore)
        removed.push(name)
      }
      return removed
    }),
  )
}

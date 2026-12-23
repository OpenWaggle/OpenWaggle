import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import { PlatformServicesLive } from '../../platform/platform-services'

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

/**
 * `fsyncPath`, so a rename or a write survives a power loss. A file system that cannot fsync a
 * folder leaves it to the system's own flush.
 */
export function syncToDisk(fileOrFolder: string) {
  return fsyncPath(fileOrFolder).pipe(Effect.ignore)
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

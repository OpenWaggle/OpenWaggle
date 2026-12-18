/**
 * The file steps of the Session Host cutover (`session-host-cutover.ts`), on the platform's
 * FileSystem for the cutover's Promise code.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../platform/platform-services'

const OWNER_DIRECTORY_MODE = 0o700
const EXISTENCE_CHECK_CONCURRENCY = 16

/** Which of `folders` exist; one that cannot be checked reads as missing. */
export function existingFolders(folders: readonly string[]) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const found = yield* Effect.forEach(
        folders,
        (folder) =>
          fs.exists(folder).pipe(
            Effect.orElseSucceed(() => false),
            Effect.map((exists) => (exists ? [folder] : [])),
          ),
        { concurrency: EXISTENCE_CHECK_CONCURRENCY },
      )
      return new Set(found.flat())
    }),
  )
}

export function rename(from: string, to: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.rename(from, to)
    }),
  )
}

export function removeIfPresent(target: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.remove(target, { force: true })
    }),
  )
}

export function makeOwnerDirectoryFor(file: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: OWNER_DIRECTORY_MODE })
    }),
  )
}

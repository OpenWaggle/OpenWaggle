/**
 * An owner-only directory (ADR 0042): what every level of a Session's scratch and evidence
 * directories is, so another local account can at most block one, never read it.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { ownedBy } from './platform-file-results'
import { isAlreadyExists, isNotFound } from '../platform/platform-file-errors'

const PRIVATE_DIRECTORY_MODE = 0o700
const PERMISSION_BITS = 0o777

/** Create `directory` owner-only, refusing a symlink, a non-directory, or another user's directory. */
export function privateDirectory(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    // Read first: each Run start finds its folders there, and a refused mkdir costs an error.
    const stats = yield* fs.lstat(directory).pipe(
      Effect.catch((error) =>
        isNotFound(error)
          ? fs.makeDirectory(directory, { mode: PRIVATE_DIRECTORY_MODE }).pipe(
              Effect.catch((made) => (isAlreadyExists(made) ? Effect.void : Effect.fail(made))),
              Effect.andThen(fs.lstat(directory)),
            )
          : Effect.fail(error),
      ),
    )
    if (stats.type !== 'Directory') {
      return yield* Effect.fail(
        new Error(`Scratch directory is not a real directory: ${directory}`),
      )
    }
    if (!ownedBy(stats, process.getuid?.())) {
      return yield* Effect.fail(
        new Error(`Scratch directory is owned by another user: ${directory}`),
      )
    }
    if (process.platform !== 'win32' && (stats.mode & PERMISSION_BITS) !== PRIVATE_DIRECTORY_MODE) {
      yield* fs.chmod(directory, PRIVATE_DIRECTORY_MODE)
    }
  })
}

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  fileModifiedMs,
  fileSizeBytes,
  isMissingPath,
} from '../../../platform/platform-file-errors'
import { runPlatformEffect } from '../../../platform/platform-services'

/** Pi's session files and their size and modification time, read side by side. */

const PI_SESSION_FILE_SUFFIX = '.jsonl'
/** A directory that cannot be listed lists nothing. */
const NO_ENTRIES: readonly string[] = []
/** Stats in flight at once: enough to hide the disk's latency, few enough to stay polite. */
const STAT_CONCURRENCY = 32

export interface PiUsageCostFileState {
  readonly file: string
  readonly size: number
  readonly mtimeMs: number
}

/**
 * Every `.jsonl` file one level under the sessions root, with its stat; unreadable ones are left
 * out. `complete` is false when a folder or file could not be read for any reason but being gone
 * (or a stray file where a folder would be),
 * so a caller can tell a removed session from one it only failed to see this time.
 */
export function listSessionFileStates(sessionsRoot: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      let complete = true
      const unreadable = <A>(fallback: A) =>
        Effect.catch((error: unknown) => {
          if (!isMissingPath(error)) complete = false
          return Effect.succeed(fallback)
        })
      const directoryNames = yield* fs.readDirectory(sessionsRoot).pipe(unreadable(NO_ENTRIES))
      const listed = yield* Effect.forEach(
        directoryNames,
        (directoryName) => {
          const directory = path.join(sessionsRoot, directoryName)
          return fs.readDirectory(directory).pipe(
            unreadable(NO_ENTRIES),
            Effect.map((entries) =>
              entries
                .filter((entry) => entry.endsWith(PI_SESSION_FILE_SUFFIX))
                .map((entry) => path.join(directory, entry)),
            ),
          )
        },
        { concurrency: STAT_CONCURRENCY },
      )
      const states = yield* Effect.forEach(
        listed.flat(),
        (file) =>
          fs.stat(file).pipe(
            Effect.map((info) => ({
              file,
              size: fileSizeBytes(info),
              mtimeMs: fileModifiedMs(info),
            })),
            // A file removed between the listing and its stat is no longer a session.
            unreadable(null),
          ),
        { concurrency: STAT_CONCURRENCY },
      )
      return {
        states: states.filter((state): state is PiUsageCostFileState => state !== null),
        complete,
      }
    }),
  )
}

/** The `.git` file of a folder, or `null` when it has none or it cannot be read. */
export function readGitPointer(directory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      return yield* fs.readFileString(path.join(directory, '.git'), 'utf8')
    }).pipe(Effect.orElseSucceed(() => null)),
  )
}

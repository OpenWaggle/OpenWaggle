/**
 * The durable write of a Usage statistics JSON file on the platform FileSystem: a private
 * temporary file, synced to disk, renamed over the file, and the folder synced after.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'

export const PRIVATE_FILE_MODE = 0o600
const TEXT_ENCODER = new TextEncoder()

/**
 * Best effort: makes the rename itself durable. It runs after the rename, so a failure here must
 * not report the write as failed. Windows cannot open a directory for fsync.
 */
function syncDirectory(directory: string) {
  if (process.platform === 'win32') return Effect.void
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const handle = yield* fs.open(directory, { flag: 'r' })
      yield* handle.sync
    }),
  ).pipe(
    // Some file systems do not support syncing a directory; the file itself is already synced.
    Effect.ignore,
  )
}

/**
 * Writes `serialized` through `temporaryPath`, synced, and renames it over `filePath`, unless
 * `stillCurrent` says a newer version was saved meanwhile. The temporary file is removed when the
 * write fails.
 */
export function writeUsageStatisticsJsonDurably(input: {
  readonly filePath: string
  readonly temporaryPath: string
  readonly serialized: string
  /** Checked just before the rename; false when a newer version was saved meanwhile. */
  readonly stillCurrent: () => boolean
}) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.dirname(input.filePath)
    const written = Effect.gen(function* () {
      yield* fs.makeDirectory(directory, { recursive: true })
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(input.temporaryPath, { flag: 'w', mode: PRIVATE_FILE_MODE })
          yield* file.writeAll(TEXT_ENCODER.encode(input.serialized))
          yield* file.sync
        }),
      )
      if (!input.stillCurrent()) {
        yield* fs.remove(input.temporaryPath, { force: true })
        return
      }
      yield* fs.rename(input.temporaryPath, input.filePath)
      yield* syncDirectory(directory)
    })
    yield* Effect.onError(written, () =>
      Effect.ignore(fs.remove(input.temporaryPath, { force: true })),
    )
  })
}

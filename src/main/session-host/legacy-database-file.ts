import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import {
  type LegacyDatabaseFileState,
  legacyDatabaseFileStateFromSizes,
} from '../boot/legacy-database-file-state'
import { platformPath, runPlatformEffect } from '../platform/platform-services'

/** A Host database at the top of the app data folder; only `session-host/` holds the real one. */
export const STRAY_HOST_DATABASE_FILE_NAME = 'session-host.sqlite'

function sizeOf(filePath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const metadata = yield* fs.stat(filePath)
    return metadata.type === 'File' ? Number(metadata.size) : Number.POSITIVE_INFINITY
  }).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === 'NotFound',
      () => Effect.succeed(null),
    ),
  )
}

/**
 * The legacy single-file database at the top of the app data folder, judged by the rule the boot
 * shim shares (`boot/legacy-database-file-state.ts`).
 */
export function legacyDatabaseFileState(databasePath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const size = yield* sizeOf(databasePath)
      const state: LegacyDatabaseFileState = legacyDatabaseFileStateFromSizes(
        size,
        size === 0 ? yield* sizeOf(`${databasePath}-wal`) : null,
      )
      return state
    }),
  )
}

/** Removes an `empty` legacy database and its empty WAL and shared-memory files. */
export function removeEmptyLegacyDatabase(databasePath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.remove(`${databasePath}-wal`, { force: true })
      yield* fs.remove(`${databasePath}-shm`, { force: true })
      yield* fs.remove(databasePath, { force: true })
    }),
  )
}

/** The legacy files `recovery status` reports when they exist. */
export function legacyDatabaseFilePaths(legacyDatabasePath: string) {
  const path = platformPath()
  return [
    legacyDatabasePath,
    path.join(path.dirname(legacyDatabasePath), STRAY_HOST_DATABASE_FILE_NAME),
  ] as const
}

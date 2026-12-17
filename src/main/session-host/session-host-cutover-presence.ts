/**
 * Whether a Session Host store, or a legacy one to move, exists: plain file checks the desktop
 * window makes at every start, kept apart from the cutover, which opens SQLite (A-F5).
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { runPlatformEffect } from '../platform/platform-services'
import { legacyDatabaseFileState } from './legacy-database-file'

export interface SessionHostCutoverPaths {
  readonly sourceDatabasePath: string
  readonly targetDatabasePath: string
  readonly recoveryDatabasePath: string
}

/** Whether `targetPath` exists; a failure other than a missing path fails. */
export function exists(targetPath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.access(targetPath).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === 'NotFound',
          () => Effect.succeed(false),
        ),
      )
    }),
  )
}

export function sessionHostTargetExists(paths: SessionHostCutoverPaths) {
  return exists(paths.targetDatabasePath)
}

/** Whether there is a legacy database to migrate; a 0-byte file holds nothing (#357). */
export async function sessionHostSourceExists(paths: SessionHostCutoverPaths) {
  return (await legacyDatabaseFileState(paths.sourceDatabasePath)) === 'present'
}

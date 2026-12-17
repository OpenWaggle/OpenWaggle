import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import {
  defaultSessionEmbeddingModel,
  type SessionEmbeddingModel,
} from '../adapters/multilingual-e5-session-embedding-model'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { openHostSqliteDatabase } from './host-sqlite-database'
import {
  legacyDatabaseFilePaths,
  legacyDatabaseFileState,
  removeEmptyLegacyDatabase,
} from './legacy-database-file'
import type { LocalSessionHostPaths } from './local-session-paths'
import { runSessionHostCutover, SESSION_HOST_SCHEMA_REVISION } from './session-host-cutover'
import { acquireSessionHostOwnership } from './session-host-ownership'

function fileStatus(filePath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const metadata = yield* fs.stat(filePath)
      return {
        exists: true as const,
        path: filePath,
        sizeBytes: Number(metadata.size),
        modifiedAt: Option.getOrElse(
          Option.map(metadata.mtime, (mtime) => mtime.getTime()),
          () => 0,
        ),
      }
    }).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === 'NotFound',
        () => Effect.succeed({ exists: false as const, path: filePath }),
      ),
    ),
  )
}

/** Runs one file system step from the Promise code below. */
function withFiles<A>(
  step: (fs: FileSystem.FileSystem, path: Path.Path) => Effect.Effect<A, unknown>,
) {
  return runPlatformEffect(
    Effect.gen(function* () {
      return yield* step(yield* FileSystem.FileSystem, yield* Path.Path)
    }),
  )
}

function activeSchema(databasePath: string) {
  const database = openHostSqliteDatabase(databasePath, { readonly: true })
  try {
    const value: unknown = database
      .prepare(
        'SELECT schema_revision, migration_revision, completed_at FROM session_host_schema_metadata WHERE singleton = 1',
      )
      .get()
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      !('schema_revision' in value) ||
      typeof value.schema_revision !== 'number' ||
      !('migration_revision' in value) ||
      typeof value.migration_revision !== 'string' ||
      !('completed_at' in value) ||
      typeof value.completed_at !== 'number'
    ) {
      return null
    }
    return {
      schemaRevision: value.schema_revision,
      migrationRevision: value.migration_revision,
      completedAt: value.completed_at,
      compatible: value.schema_revision === SESSION_HOST_SCHEMA_REVISION,
    }
  } finally {
    database.close()
  }
}

/**
 * Leftover legacy files at the top of the app data folder. `empty` ones hold nothing, and restore
 * and cutover treat them as absent.
 */
async function legacyFileStatuses(paths: LocalSessionHostPaths) {
  const statuses = await Promise.all(
    legacyDatabaseFilePaths(paths.legacyDatabasePath).map(async (filePath) => {
      const status = await fileStatus(filePath)
      if (!status.exists) return null
      return { ...status, empty: (await legacyDatabaseFileState(filePath)) === 'empty' }
    }),
  )
  return statuses.filter((status) => status !== null)
}

export async function sessionHostRecoveryStatus(paths: LocalSessionHostPaths) {
  const [active, recovery, legacy] = await Promise.all([
    fileStatus(paths.databasePath),
    fileStatus(paths.recoveryDatabasePath),
    legacyFileStatuses(paths),
  ])
  return {
    active: {
      ...active,
      ...(active.exists ? { schema: activeSchema(active.path) } : {}),
    },
    recovery,
    legacy,
  }
}

function archivePath(paths: LocalSessionHostPaths, now: number) {
  return platformPath().join(paths.stateRoot, `session-host.before-restore-${String(now)}.sqlite`)
}

function restoredSourceArtifactPath(paths: LocalSessionHostPaths, now: number) {
  return platformPath().join(paths.stateRoot, `restored-pre-cutover-source-${String(now)}.sqlite`)
}

function checkpoint(databasePath: string) {
  const database = openHostSqliteDatabase(databasePath)
  try {
    database.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    database.close()
  }
}

export async function restorePreCutoverDatabase(
  paths: LocalSessionHostPaths,
  now = Date.now(),
  model: SessionEmbeddingModel = defaultSessionEmbeddingModel,
) {
  await withFiles((fs) =>
    fs.access(paths.databasePath).pipe(Effect.andThen(fs.access(paths.recoveryDatabasePath))),
  )
  const ownership = await acquireSessionHostOwnership(paths.databasePath)
  const preservedActivePath = archivePath(paths, now)
  const restoredSourceArtifact = restoredSourceArtifactPath(paths, now)
  let activePreserved = false
  try {
    const legacy = await legacyDatabaseFileState(paths.legacyDatabasePath)
    if (legacy === 'present') {
      throw new Error(`Legacy database path is already occupied: ${paths.legacyDatabasePath}`)
    }
    // A 0-byte file there holds nothing; the restore installs the recovery copy in its place.
    if (legacy === 'empty') await removeEmptyLegacyDatabase(paths.legacyDatabasePath)
    checkpoint(paths.databasePath)
    await withFiles((fs) => fs.rename(paths.databasePath, preservedActivePath))
    activePreserved = true
    let legacyInstalled = false
    try {
      await withFiles((fs, path) =>
        Effect.scoped(
          Effect.gen(function* () {
            const stagingDirectory = yield* fs.makeTempDirectoryScoped({
              directory: path.dirname(paths.legacyDatabasePath),
              prefix: '.openwaggle-restore-',
            })
            const stagedSourcePath = path.join(stagingDirectory, 'source.sqlite')
            yield* fs.copyFile(paths.recoveryDatabasePath, stagedSourcePath)
            yield* fs.link(stagedSourcePath, paths.legacyDatabasePath)
            legacyInstalled = true
          }),
        ),
      )
      const result = await runSessionHostCutover(
        {
          sourceDatabasePath: paths.legacyDatabasePath,
          targetDatabasePath: paths.databasePath,
          recoveryDatabasePath: restoredSourceArtifact,
        },
        now,
        model,
      )
      await withFiles((fs) => fs.remove(restoredSourceArtifact, { force: true }))
      return { status: 'restored' as const, preservedActivePath, migration: result }
    } catch (error) {
      await withFiles((fs) =>
        Effect.gen(function* () {
          if (legacyInstalled) yield* fs.remove(paths.legacyDatabasePath, { force: true })
          yield* fs.remove(paths.databasePath, { force: true })
          yield* fs.rename(preservedActivePath, paths.databasePath)
        }),
      )
      activePreserved = false
      throw error
    }
  } finally {
    if (!activePreserved) {
      await withFiles((fs) => fs.remove(preservedActivePath, { force: true }))
    }
    await ownership.release()
  }
}

export async function deletePreCutoverDatabase(paths: LocalSessionHostPaths) {
  const ownership = await acquireSessionHostOwnership(paths.databasePath)
  try {
    const recovery = await fileStatus(paths.recoveryDatabasePath)
    if (!recovery.exists) return { status: 'not-found' as const, path: recovery.path }
    await withFiles((fs) => fs.remove(recovery.path))
    return { status: 'deleted' as const, path: recovery.path, sizeBytes: recovery.sizeBytes }
  } finally {
    await ownership.release()
  }
}

import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from './sqlite-client'
import { Context, Effect, Layer } from 'effect'
import { appPaths } from '../desktop-shell/app-paths'
import { PlatformServicesLive, platformPath } from '../platform/platform-services'
import { DatabaseBootstrapError } from '../errors'
import {
  type AppDatabaseAccess,
  isAppDatabaseClientIsolated,
  setAppDatabaseAccessMode,
} from './database-access-mode'
import { SQLITE_PREPARE_CACHE_SIZE } from './database-constants'
import { runMigrations } from './database-migration-runner'
import { normalizeSessionSummaryMigrationLedger } from './database-summary-migration-compatibility'
import { repairSessionHostMigrationLedger } from './session-host-ledger-repair'

export interface AppDatabaseService {
  readonly path: string
}

export class AppDatabase extends Context.Service<AppDatabase, AppDatabaseService>()(
  '@openwaggle/AppDatabase',
) {}

function getDatabasePath() {
  return platformPath().join(appPaths.userData(), 'session-host', 'session-host.sqlite')
}

export type { AppDatabaseAccess } from './database-access-mode'

let databaseLayerCreated = false

export function configureAppDatabaseAccess(access: AppDatabaseAccess) {
  if (databaseLayerCreated) {
    throw new Error('App database access must be configured before runtime initialization.')
  }
  setAppDatabaseAccessMode(access)
}

const createMigrationsTable = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `)
})

export const runAppDatabaseMigrations = Effect.gen(function* () {
  yield* createMigrationsTable
  yield* normalizeSessionSummaryMigrationLedger(yield* SqlClient.SqlClient)
  yield* repairSessionHostMigrationLedger
  yield* runMigrations()
})

const makeDatabaseLayer = Effect.gen(function* () {
  databaseLayerCreated = true
  const databasePath = isAppDatabaseClientIsolated() ? ':memory:' : getDatabasePath()

  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(databasePath), { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new DatabaseBootstrapError({
          stage: 'mkdir',
          message: `Failed to prepare database directory for ${databasePath}`,
          cause,
        }),
    ),
  )

  // Opening the database throws, so a failure is a defect, not a DatabaseBootstrapError.
  const sqliteLayer = SqliteClient.layer({
    filename: databasePath,
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })

  const setupLayer = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* sql.unsafe('PRAGMA foreign_keys = ON;')
      yield* sql.unsafe('PRAGMA busy_timeout = 5000;')
      yield* sql.unsafe('PRAGMA journal_mode = WAL;')
      yield* runAppDatabaseMigrations
    }).pipe(
      Effect.mapError(
        (cause) =>
          new DatabaseBootstrapError({
            stage: 'setup',
            message: `Failed to initialize database at ${databasePath}`,
            cause,
          }),
      ),
    ),
  )

  return Layer.mergeAll(
    sqliteLayer,
    Layer.succeed(AppDatabase, { path: databasePath } satisfies AppDatabaseService),
    setupLayer.pipe(Layer.provide(sqliteLayer)),
  )
}).pipe(Layer.unwrap, Layer.provide(PlatformServicesLive))

export const AppDatabaseLive = makeDatabaseLayer

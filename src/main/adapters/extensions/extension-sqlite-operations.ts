import type {
  ExtensionSqliteMigrateResult,
  ExtensionSqliteMigration,
  ExtensionSqliteParams,
  ExtensionSqliteStatement,
} from '@openwaggle/extension-sdk'
import type Database from 'better-sqlite3'
import { refusedExtensionSqliteSql } from './extension-sqlite-helpers'
import { bindArguments, rowFromDatabase, runResultFromDatabase } from './extension-sqlite-helpers'

type BetterSqliteDatabase = Database.Database

/** The largest value SQLite's `user_version` (a signed 32-bit integer) holds. */
const MAX_USER_VERSION = 2_147_483_647

function preparedStatement(db: BetterSqliteDatabase, sql: string) {
  const refusal = refusedExtensionSqliteSql(sql)
  if (refusal !== null) throw new Error(refusal)
  const statement = db.prepare(sql)
  statement.safeIntegers(true)
  return statement
}

/** A transaction the extension's SQL left open would hold the connection's write lock. */
function settle<T>(db: BetterSqliteDatabase, body: () => T) {
  try {
    return body()
  } finally {
    if (db.inTransaction) db.exec('ROLLBACK')
  }
}

export function queryRows(db: BetterSqliteDatabase, sql: string, params?: ExtensionSqliteParams) {
  return settle(db, () =>
    preparedStatement(db, sql)
      .all(...bindArguments(params))
      .map(rowFromDatabase),
  )
}

export function getRow(db: BetterSqliteDatabase, sql: string, params?: ExtensionSqliteParams) {
  return settle(db, () => {
    const row: unknown = preparedStatement(db, sql).get(...bindArguments(params))
    return row === undefined ? null : rowFromDatabase(row)
  })
}

function runOne(db: BetterSqliteDatabase, sql: string, params?: ExtensionSqliteParams) {
  const info = preparedStatement(db, sql).run(...bindArguments(params))
  return runResultFromDatabase(info)
}

export function runStatement(
  db: BetterSqliteDatabase,
  sql: string,
  params?: ExtensionSqliteParams,
) {
  return settle(db, () => runOne(db, sql, params))
}

/** Every statement or none: `IMMEDIATE` takes the write lock first, so a busy file fails up front. */
export function runTransaction(
  db: BetterSqliteDatabase,
  statements: readonly ExtensionSqliteStatement[],
) {
  const atomic = db.transaction((batch: readonly ExtensionSqliteStatement[]) =>
    batch.map((statement) => runOne(db, statement.sql, statement.params)),
  )
  return atomic.immediate(statements)
}

function currentUserVersion(db: BetterSqliteDatabase) {
  const version: unknown = db.pragma('user_version', { simple: true })
  return typeof version === 'number' ? version : 0
}

function orderedMigrations(migrations: readonly ExtensionSqliteMigration[]) {
  const ordered = migrations.toSorted((left, right) => left.version - right.version)
  for (const [index, migration] of ordered.entries()) {
    if (migration.version > MAX_USER_VERSION) {
      throw new Error(`Migration version ${String(migration.version)} is too large.`)
    }
    if (index > 0 && ordered[index - 1]?.version === migration.version) {
      throw new Error(`Migration version ${String(migration.version)} is listed twice.`)
    }
  }
  return ordered
}

/**
 * Applies one migration unless the file already has its version. The version is read again inside
 * the `IMMEDIATE` transaction that holds the write lock: another process (the app and its Session
 * Host each run an extension) may have migrated the file since the read before it, and applying an
 * older version there would set `user_version` back. Returns the file's version afterwards.
 */
function applyMigration(db: BetterSqliteDatabase, migration: ExtensionSqliteMigration) {
  const scripts = typeof migration.sql === 'string' ? [migration.sql] : migration.sql
  for (const script of scripts) {
    const refusal = refusedExtensionSqliteSql(script)
    if (refusal !== null) throw new Error(refusal)
  }
  // `user_version` is part of the transaction, so a failed script leaves the old version too.
  return db
    .transaction(() => {
      const locked = currentUserVersion(db)
      if (locked >= migration.version) return { version: locked, applied: false }
      for (const script of scripts) db.exec(script)
      db.pragma(`user_version = ${String(migration.version)}`)
      return { version: migration.version, applied: true }
    })
    .immediate()
}

/**
 * Applies the migrations above the database's `PRAGMA user_version` in ascending order, each in
 * its own transaction with the version bump. A failing version stops the run and keeps the ones
 * before it, which the next call does not repeat. A version another process reached meanwhile is
 * neither applied nor reported as applied.
 */
export function migrateDatabase(
  db: BetterSqliteDatabase,
  migrations: readonly ExtensionSqliteMigration[],
) {
  const ordered = orderedMigrations(migrations)
  let currentVersion = currentUserVersion(db)
  const appliedVersions: number[] = []
  for (const migration of ordered) {
    if (migration.version <= currentVersion) continue
    const outcome = applyMigration(db, migration)
    currentVersion = outcome.version
    if (outcome.applied) appliedVersions.push(migration.version)
  }
  return { currentVersion, appliedVersions } satisfies ExtensionSqliteMigrateResult
}

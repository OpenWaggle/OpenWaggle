import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { APP_MIGRATIONS, type AppMigration } from './database-migrations'
import { normalizeSessionSummaryMigrationLedger } from './database-summary-migration-compatibility'

const STRICT_MIGRATION_IDENTITY_FROM = 26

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

export function runMigrations(migrations: readonly AppMigration[] = APP_MIGRATIONS) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* createMigrationsTable
    yield* normalizeSessionSummaryMigrationLedger(sql)

    for (const migration of migrations) {
      const existingRows = yield* sql<{ id: number; name: string }>`
      SELECT id, name
      FROM _migrations
      WHERE id = ${migration.id}
      LIMIT 1
    `

      if (existingRows.length > 0) {
        if (
          migration.id >= STRICT_MIGRATION_IDENTITY_FROM &&
          existingRows[0]?.name !== migration.name
        ) {
          return yield* Effect.fail(
            new Error(
              `Migration ${migration.id} belongs to ${existingRows[0]?.name}, not ${migration.name}.`,
            ),
          )
        }
        continue
      }

      // A column that is already present means the change landed under a different ledger id, so the
      // ALTER would fail and take boot with it. Record the migration and move on.
      const skip =
        migration.skipIfColumns ??
        (migration.skipIfColumn
          ? { table: migration.skipIfColumn.table, columns: [migration.skipIfColumn.column] }
          : undefined)
      if (skip) {
        const columns = yield* sql<{ name: string }>`
        SELECT name FROM pragma_table_info(${skip.table})
      `
        if (skip.columns.every((name) => columns.some((column) => column.name === name))) {
          yield* sql`
          INSERT INTO _migrations (id, name, applied_at)
          VALUES (${migration.id}, ${migration.name}, ${new Date().toISOString()})
        `
          continue
        }
      }

      const rebuiltTable = migration.withForeignKeysOff?.rebuiltTable
      const apply = sql.withTransaction(
        Effect.gen(function* () {
          const brokenBefore = rebuiltTable ? yield* brokenReferences(sql, rebuiltTable) : 0
          if (migration.run) yield* migration.run(sql)
          for (const statement of migration.statements) {
            yield* sql.unsafe(statement)
          }
          if (rebuiltTable) {
            yield* failOnNewBrokenReferences(sql, migration, rebuiltTable, brokenBefore)
          }
          yield* sql`
          INSERT INTO _migrations (id, name, applied_at)
          VALUES (${migration.id}, ${migration.name}, ${new Date().toISOString()})
        `
        }),
      )
      yield* migration.withForeignKeysOff ? withForeignKeysOff(sql, apply) : apply
    }
  })
}

/** Turns foreign keys off around `effect` and back to what they were; SQLite ignores it mid-transaction. */
function withForeignKeysOff<A, E, R>(sql: SqlClient.SqlClient, effect: Effect.Effect<A, E, R>) {
  return Effect.gen(function* () {
    const [state] = yield* sql<{ readonly foreign_keys: number }>`PRAGMA foreign_keys`
    const enabled = state?.foreign_keys === 1
    yield* sql.unsafe('PRAGMA foreign_keys = OFF')
    return yield* effect.pipe(
      Effect.ensuring(
        enabled ? sql.unsafe('PRAGMA foreign_keys = ON').pipe(Effect.orDie) : Effect.void,
      ),
    )
  })
}

/** How many rows refer to a row of `parent` that does not exist. */
function brokenReferences(sql: SqlClient.SqlClient, parent: string) {
  return Effect.gen(function* () {
    const referring = yield* sql<{ readonly name: string }>`
      SELECT DISTINCT tables.name
      FROM sqlite_master AS tables, pragma_foreign_key_list(tables.name) AS foreign_keys
      WHERE tables.type = 'table' AND foreign_keys."table" = ${parent}
    `
    let broken = 0
    for (const { name } of referring) {
      const rows = yield* sql.unsafe<{ readonly parent: string }>(
        `PRAGMA foreign_key_check("${name.replaceAll('"', '""')}")`,
      )
      broken += rows.filter((row) => row.parent === parent).length
    }
    return broken
  })
}

function failOnNewBrokenReferences(
  sql: SqlClient.SqlClient,
  migration: AppMigration,
  parent: string,
  brokenBefore: number,
) {
  return Effect.gen(function* () {
    const brokenAfter = yield* brokenReferences(sql, parent)
    if (brokenAfter <= brokenBefore) return
    return yield* Effect.fail(
      new Error(
        `Migration ${migration.id} (${migration.name}) left ${brokenAfter - brokenBefore} rows that refer to missing rows of ${parent}.`,
      ),
    )
  })
}

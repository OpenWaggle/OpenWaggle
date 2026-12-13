import type * as SqlClient from 'effect/sql/SqlClient'
import type * as Effect from 'effect/Effect'

export interface DatabaseMigrationDefinition {
  readonly id: number
  readonly name: string
  readonly statements: readonly string[]
  readonly run?: (sql: SqlClient.SqlClient) => Effect.Effect<void, unknown>
  /** Skip a column migration already applied under an earlier ledger id. */
  readonly skipIfColumn?: { readonly table: string; readonly column: string }
  /**
   * Run with foreign keys off, for a migration that rebuilds `rebuiltTable` while other tables
   * refer to it (SQLite's documented rebuild procedure). Dropping such a table with them on deletes
   * every row that cascades from it. Before it commits, the runner fails the migration if more rows
   * refer to a missing row of that table than before; rows that were already broken stay as they
   * were, so an older database never stops opening for them.
   */
  readonly withForeignKeysOff?: { readonly rebuiltTable: string }
}

import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { AppMigration } from './database-migrations'
import { WORKSPACE_KIND_SETTING_MIGRATION_ID } from './session-host-schema-identity'

/**
 * The settings key of the default Workspace kind before ADR 0080 renamed "Session environment
 * mode" to Workspace kind. Migration 96 copies it rather than moving it: a copy is cheaper and
 * safer than a move, and the old row costs nothing, since the settings store reads only
 * `CURRENT_SETTINGS_KEYS` and ignores it. No older app reads it either: beta.53 and earlier refuse
 * a ledger above 94. The 1.0 cleanup deletes the row (see the persistence-and-migrations memory).
 */
export const LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY = 'defaultSessionEnvironmentMode'
const DEFAULT_WORKSPACE_KIND_SETTINGS_KEY = 'defaultWorkspaceKind'

/**
 * Copies the saved value to the new key once. A value already saved under the new key wins. The
 * copy keeps the saved JSON as it is: the settings snapshot validates it on read like any other
 * saved value.
 */
export const WORKSPACE_KIND_SETTING_MIGRATION_STATEMENT = `
  INSERT INTO settings_store (key, value_json, updated_at)
  SELECT '${DEFAULT_WORKSPACE_KIND_SETTINGS_KEY}', value_json, updated_at
  FROM settings_store
  WHERE key = '${LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY}'
  ON CONFLICT(key) DO NOTHING
`

export const WORKSPACE_KIND_SETTING_MIGRATION = {
  id: WORKSPACE_KIND_SETTING_MIGRATION_ID,
  name: 'default-workspace-kind-setting',
  statements: [],
  run: (sql: SqlClient.SqlClient) =>
    Effect.gen(function* () {
      // A database built from the Session Host target schema may not hold the settings table.
      const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings_store'
      `
      if (tables.length === 0) return
      yield* sql.unsafe(WORKSPACE_KIND_SETTING_MIGRATION_STATEMENT)
    }),
} satisfies AppMigration

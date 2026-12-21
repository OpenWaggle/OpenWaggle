import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { AppMigration } from './database-migrations'
import { EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN } from './database-schema'
import { EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION_ID } from './session-host-schema-identity'

/**
 * ADR 0094 removed extension Trust: a found extension is on unless the person turned it off.
 * Migration 99 reads that out of the lifecycle rows written before it. There, a row existed only
 * once a person acted, and many of those actions left `enabled = 0` without the person turning
 * the extension off:
 *
 * - A row written exactly once (`installed_at = updated_at`) is a lone Trust or a lone build
 *   approval: the person never got through Enable. It turns on.
 * - `reload_status = 'failed'` is a load failure, after which the app turned the extension off by
 *   itself. It turns on, and the failure stays recorded, so it runs once its files change.
 * - Every other row keeps `enabled`. A Disable wrote what a Trust writes (`enabled = 0`, no reload),
 *   so only a later write tells them apart. Its known misses stay off: Trust followed by a build
 *   approval, and an accepted update, which both wrote a second time without the person turning
 *   anything off.
 *
 * It runs once. Rows written after it are read as stored, so a Disable made after ADR 0094 stays.
 */
export const EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION_STATEMENT = `
  UPDATE extension_lifecycle_state
  SET enabled = 1
  WHERE enabled = 0
    AND (
      installed_at = updated_at
      OR reload_status = '${EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.FAILED}'
    )
`

export const EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION = {
  id: EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION_ID,
  name: 'extension-lifecycle-no-trust',
  statements: [],
  run: (sql: SqlClient.SqlClient) =>
    Effect.gen(function* () {
      // A database built from the Session Host target schema may not hold the table.
      const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'extension_lifecycle_state'
      `
      if (tables.length === 0) return
      yield* sql.unsafe(EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION_STATEMENT)
    }),
} satisfies AppMigration

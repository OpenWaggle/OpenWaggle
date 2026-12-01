import * as SqlClient from '@effect/sql/SqlClient'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { SETTINGS_KEY_SELECTED_MODELS_BY_PROJECT } from '../store/settings/keys'

const logger = createLogger('project-default-model-clean-slate')

/** Recorded once the per-project picks remembered before ADR 0073 have been dropped. */
export const PROJECT_DEFAULT_MODELS_CLEARED_KEY = 'projectDefaultModelsCleared'

/**
 * The clean-slate upgrade of ADR 0073. Before it, every composer pick with no Session open wrote
 * the open project's `selectedModelsByProject` entry, so those entries were never chosen as
 * defaults; they are dropped, not migrated, and the map from then on holds only personal Project
 * default models set in Settings. `selectedModel` stays as the app-wide Default model.
 *
 * Gated by a `settings_store` marker written in the same transaction, so it runs once and never
 * wipes a default set deliberately after the upgrade. Not a ledger migration: a new migration id
 * would fence older binaries out of the database. A failure is logged and retried at the next
 * Host start; it never stops the Host.
 */
export const clearImplicitProjectDefaultModels = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const cleared = yield* sql.withTransaction(
    Effect.gen(function* () {
      const done = yield* sql<{ readonly key: string }>`
        SELECT key FROM settings_store WHERE key = ${PROJECT_DEFAULT_MODELS_CLEARED_KEY}
      `
      if (done.length > 0) return false
      const now = Date.now()
      yield* sql`
        UPDATE settings_store SET value_json = ${'{}'}, updated_at = ${now}
        WHERE key = ${SETTINGS_KEY_SELECTED_MODELS_BY_PROJECT} AND value_json <> ${'{}'}
      `
      yield* sql`
        INSERT INTO settings_store (key, value_json, updated_at)
        VALUES (${PROJECT_DEFAULT_MODELS_CLEARED_KEY}, ${'true'}, ${now})
      `
      return true
    }),
  )
  if (cleared) logger.info('Dropped the per-project model picks remembered before ADR 0073')
}).pipe(
  Effect.catchAllCause((cause) =>
    Effect.sync(() => {
      if (Cause.isInterruptedOnly(cause)) return
      logger.warn(
        'Project default model clean slate failed; it will retry at the next Host start',
        {
          cause: Cause.pretty(cause),
        },
      )
    }),
  ),
)

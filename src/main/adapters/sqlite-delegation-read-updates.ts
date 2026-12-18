import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { selectedDelegationRowIds } from './sqlite-delegation-page'
import type { DelegationHistoryDescriptor } from './sqlite-delegation-query-model'
import { historyRowSchema, orchestrationUpdateRowSchema } from './sqlite-delegation-query-rows'
import { decodeSqlRows } from './sqlite-row-schema'

/** The orchestration updates a Delegation read selected, oldest first (ADR 0030, 2026-12-14). */
export function readDelegationUpdateHistory(
  sql: SqlClient.SqlClient,
  selected: readonly DelegationHistoryDescriptor[],
) {
  const updateIds = selectedDelegationRowIds(selected, 'update')
  if (updateIds.length === 0) return Effect.succeed([])
  return sql`
    SELECT rowid AS cursor_id, id, kind, state, source_run_id, submission_revision, summary,
      status, created_at
    FROM session_orchestration_updates WHERE rowid IN ${sql.in(updateIds)}
    ORDER BY created_at, rowid
  `.pipe(
    Effect.flatMap(
      decodeSqlRows(
        historyRowSchema(orchestrationUpdateRowSchema),
        'session_orchestration_updates',
      ),
    ),
  )
}

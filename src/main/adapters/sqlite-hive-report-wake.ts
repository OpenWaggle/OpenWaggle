import type * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'

/**
 * Delegation states of a Worker whose result is already in: its parent accepted it, or has yet to
 * review it. A Run on such a Worker that its parent's agent did not send (a Heartbeat, the person,
 * another Session) records no Worker update when it ends, and neither does one the parent's agent
 * sends while the result waits for review, since only an accepted Delegation reopens. A report
 * such a Run sends up the Hive is the only word its parent gets, and it wakes an idle parent or
 * Queen (ADR 0030, amended 2026-12-04).
 * A Worker still on its task answers with its result instead (unless it opts in with `wake: true`
 * or `requestReply: true`, ADR 0030 amended 2026-12-21), and a cancelled one is closed.
 */
export const REPORT_WAKE_DELEGATION_STATES = ['accepted', 'ready_for_review'] as const

/**
 * The parent and Queen to ask for a wake now that a Run of Worker `sessionId` has ended: those its
 * Runs' reports reached that no Run has read yet. That covers the Run that just ended and any
 * earlier one that ended without settling, such as a Run a replace displaced, which asked for no
 * wake itself. The Worker has no other Run, so each source Run has ended. The wake candidate
 * (`sqlite-hive-parent-wake-candidate.ts`) decides whether each one wakes.
 */
export function reportWakeTargets(sql: SqlClient.SqlClient, input: { readonly sessionId: string }) {
  return sql<{ readonly target_session_id: string }>`
    SELECT DISTINCT deliveries.target_session_id
    FROM cross_session_reports AS reports
    JOIN cross_session_report_deliveries AS deliveries ON deliveries.report_id = reports.id
    JOIN session_spawn_lineage AS lineage ON lineage.child_session_id = reports.source_session_id
    JOIN delegation_contracts AS delegation
      ON delegation.child_session_id = reports.source_session_id
    WHERE reports.source_session_id = ${input.sessionId}
      AND deliveries.status = ${'pending'}
      AND deliveries.may_wake = ${1}
      AND deliveries.target_session_id IN (
        lineage.parent_session_id, lineage.hive_root_session_id
      )
      AND (
        (reports.wake = ${1} AND delegation.state != ${'cancelled'})
        OR (
          reports.source_run_id IS NOT NULL
          AND delegation.state IN ${sql.in([...REPORT_WAKE_DELEGATION_STATES])}
        )
      )
    ORDER BY deliveries.target_session_id
  `.pipe(Effect.map((rows) => rows.map((row) => SessionId(row.target_session_id))))
}

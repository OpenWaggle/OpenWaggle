import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { REPORT_WAKE_DELEGATION_STATES } from './sqlite-hive-report-wake'
import type { ReportSourceRow } from './sqlite-session-report-targets'

/**
 * Refusal message when a caller sets `wake: true` on a report outside the upward non-cancelled
 * Worker → parent/Queen boundary (ADR 0030, amended 2026-12-21).
 */
export const REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE =
  'wake: true applies only to reports from a non-cancelled Worker to its parent or Queen; use follow_up, steer, or message to start or reach other Sessions.'

/**
 * Outcome note returned when a working Worker sends a passive report (neither `wake: true` nor
 * `requestReply: true`) to an idle parent or Queen (ADR 0030, amended 2026-12-21).
 */
export const IDLE_ANCESTOR_REPORT_NOTE =
  'Target parent or Queen is currently idle; this report is queued and did not wake it. It will be read on its next Run or when your Run ends. Pass wake: true (or requestReply: true if you expect a reply) if it needs to act now.'

function ancestorTargets(source: ReportSourceRow) {
  const ancestors = new Set<string>()
  if (source.parent_session_id) ancestors.add(source.parent_session_id)
  if (source.hive_root_session_id) ancestors.add(source.hive_root_session_id)
  return ancestors
}

function loadWorkerDelegationState(sql: SqlClient.SqlClient, source: ReportSourceRow) {
  if (!source.parent_session_id) return Effect.succeed<string | null>(null)
  return sql<{ readonly state: string }>`
    SELECT state FROM delegation_contracts WHERE child_session_id = ${source.session_id} LIMIT 1
  `.pipe(Effect.map((rows) => rows[0]?.state ?? null))
}

function hasIdleTarget(sql: SqlClient.SqlClient, targetIds: readonly string[]) {
  if (targetIds.length === 0) return Effect.succeed(false)
  return sql<{ readonly id: string }>`
    SELECT sessions.id
    FROM sessions
    LEFT JOIN session_control_states AS states ON states.session_id = sessions.id
    WHERE sessions.id IN ${sql.in(targetIds)}
      AND states.active_run_id IS NULL
    LIMIT 1
  `.pipe(Effect.map((rows) => rows.length > 0))
}

/**
 * Validates explicit `wake: true` against the upward non-cancelled Worker → parent/Queen boundary,
 * derives the stored `wake` flag (`wake || requestReply`), and attaches `IDLE_ANCESTOR_REPORT_NOTE`
 * when a passive report from a still-working Worker lands on an idle parent or Queen.
 */
export function evaluateReportWakePolicy(
  sql: SqlClient.SqlClient,
  input: {
    readonly source: ReportSourceRow
    readonly targetSessionIds: readonly string[]
    readonly explicitWake: boolean
    readonly requestReply: boolean
  },
) {
  return Effect.gen(function* () {
    const ancestors = ancestorTargets(input.source)
    const delegationState = yield* loadWorkerDelegationState(sql, input.source)
    const isActiveWorker =
      input.source.parent_session_id !== null &&
      delegationState !== null &&
      delegationState !== 'cancelled'

    if (input.explicitWake) {
      const everyTargetIsAncestor =
        input.targetSessionIds.length > 0 && input.targetSessionIds.every((id) => ancestors.has(id))
      if (!isActiveWorker || !everyTargetIsAncestor) {
        return { refused: true, message: REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE } as const
      }
    }

    const addressedAncestors = input.targetSessionIds.filter((id) => ancestors.has(id))
    const wake =
      input.explicitWake || (input.requestReply && isActiveWorker && addressedAncestors.length > 0)
    if (wake || !isActiveWorker) {
      return { refused: false, wake } as const
    }

    const resultAlreadyIn = REPORT_WAKE_DELEGATION_STATES.some((state) => state === delegationState)
    if (resultAlreadyIn) {
      return { refused: false, wake: false } as const
    }

    const idle = yield* hasIdleTarget(sql, addressedAncestors)
    return idle
      ? ({ refused: false, wake: false, idleAncestorNote: IDLE_ANCESTOR_REPORT_NOTE } as const)
      : ({ refused: false, wake: false } as const)
  })
}

/** Ancestor targets of a newly accepted report that opted into immediate wake. */
export function selectImmediateReportWakeTargets(
  sql: SqlClient.SqlClient,
  input: { readonly reportId: string },
) {
  return sql<{ readonly target_session_id: string }>`
    SELECT deliveries.target_session_id
    FROM cross_session_reports AS reports
    JOIN cross_session_report_deliveries AS deliveries ON deliveries.report_id = reports.id
    JOIN session_spawn_lineage AS lineage ON lineage.child_session_id = reports.source_session_id
    JOIN delegation_contracts AS delegation
      ON delegation.child_session_id = reports.source_session_id
    WHERE reports.id = ${input.reportId}
      AND reports.wake = 1
      AND deliveries.status = ${'pending'}
      AND deliveries.may_wake = 1
      AND delegation.state != ${'cancelled'}
      AND deliveries.target_session_id IN (lineage.parent_session_id, lineage.hive_root_session_id)
  `.pipe(Effect.map((rows) => rows.map((row) => row.target_session_id)))
}

/** Reads `sessions.pi_session_file` for ADR 0051 pi-CLI guard before a manual wake Run. */
export function selectSessionPiFileForWake(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: string },
) {
  return sql<{ readonly pi_session_file: string | null }>`
    SELECT pi_session_file FROM sessions WHERE id = ${input.sessionId} LIMIT 1
  `.pipe(
    Effect.map((rows) => rows[0]?.pi_session_file ?? null),
    Effect.catch(() => Effect.succeed<string | null>(null)),
  )
}

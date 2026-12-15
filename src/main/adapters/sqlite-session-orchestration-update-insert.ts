import type * as SqlClient from 'effect/sql/SqlClient'
import type { OrchestrationUpdateKind } from '@shared/types/orchestration-update'
import * as Effect from 'effect/Effect'

/** The longest Worker text an orchestration update carries; the full result stays in the Worker. */
export const ORCHESTRATION_UPDATE_SUMMARY_LIMIT = 100_000

export interface OrchestrationUpdateInsert {
  readonly updateId: string
  readonly parentSessionId: string
  readonly workerSessionId: string
  readonly delegationId: string
  readonly sourceRunId: string
  readonly state: 'ready_for_review' | 'needs_attention'
  readonly kind: OrchestrationUpdateKind
  /** The submission the update names: one the Worker made, or a reply the Host captured. */
  readonly submissionRevision?: number
  readonly summary: string
  readonly now: number
  /**
   * Who caused the update (`sqlite-hive-wake-trigger-authority.ts`): the caller of a Worker's own
   * Delegation change, or the agent of the Worker Run whose end recorded it.
   */
  readonly triggerCallerId: string
  /** False for an update the parent reads at its next Run without a wake. Defaults to true. */
  readonly mayWake?: boolean
}

/**
 * Records a pending orchestration update for a Worker's parent. Every update is its own entry
 * (ADR 0030, amended 2026-12-14): one Worker Run that submits and then ends with a reply records
 * both, in order, and the parent reads both. An id names one event, so recording the same event
 * again changes nothing.
 */
export function insertOrchestrationUpdate(
  sql: SqlClient.SqlClient,
  input: OrchestrationUpdateInsert,
) {
  return sql`
    INSERT INTO session_orchestration_updates (
      id, parent_session_id, worker_session_id, delegation_id, source_run_id,
      state, kind, submission_revision, summary, status, created_at, trigger_caller_id, may_wake
    ) VALUES (
      ${input.updateId}, ${input.parentSessionId}, ${input.workerSessionId},
      ${input.delegationId}, ${input.sourceRunId}, ${input.state}, ${input.kind},
      ${input.submissionRevision ?? null},
      ${input.summary.slice(0, ORCHESTRATION_UPDATE_SUMMARY_LIMIT)}, ${'pending'}, ${input.now},
      ${input.triggerCallerId}, ${input.mayWake === false ? 0 : 1}
    )
    ON CONFLICT (id) DO NOTHING
  `
}

/**
 * Tells a Worker's parent about a Delegation change the Worker made itself through the Hive tool:
 * a submitted result, or its own request for help (`needs_attention`). Before this, only a Run's
 * end told the parent, so a Worker that submitted explicitly was never reported. The update
 * names the Worker's latest Run; a Worker that never ran has none, and nothing is recorded.
 */
export function recordWorkerOrchestrationUpdate(
  sql: SqlClient.SqlClient,
  input: {
    readonly delegationId: string
    readonly parentSessionId: string
    readonly workerSessionId: string
    readonly state: 'ready_for_review' | 'needs_attention'
    readonly kind: 'submission' | 'worker_request'
    /** Distinguishes this update from the Run-end update the same Run might also record. */
    readonly cause: string
    readonly submissionRevision?: number
    readonly summary: string
    readonly now: number
    /** The caller that made the change. */
    readonly triggerCallerId: string
  },
) {
  return Effect.gen(function* () {
    const runs = yield* sql<{ readonly id: string }>`
      SELECT id FROM session_runs WHERE session_id = ${input.workerSessionId}
      ORDER BY created_at DESC, id DESC LIMIT 1
    `
    const sourceRunId = runs[0]?.id
    if (!sourceRunId) return undefined
    const updateId = `orchestration:${input.delegationId}:${sourceRunId}:${input.cause}`
    yield* insertOrchestrationUpdate(sql, {
      updateId,
      parentSessionId: input.parentSessionId,
      workerSessionId: input.workerSessionId,
      delegationId: input.delegationId,
      sourceRunId,
      state: input.state,
      kind: input.kind,
      ...(input.submissionRevision === undefined
        ? {}
        : { submissionRevision: input.submissionRevision }),
      summary: input.summary,
      now: input.now,
      triggerCallerId: input.triggerCallerId,
    })
    return updateId
  })
}

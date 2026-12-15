import type * as SqlClient from 'effect/sql/SqlClient'
import type { RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { settleUnsuccessfulWorker } from './sqlite-worker-run-outcome-updates'
import { loadWorkerDelegation } from './sqlite-worker-delegation-row'

/**
 * How long after a Worker Run's last transcript entry the restarted Host still wakes its parent
 * about the Run it lost (ADR 0030, amended 2026-12-14). Later, the parent reads the update at its
 * next Run: waking it would act on news that old.
 */
export const HOST_LOSS_WAKE_WINDOW_MS = 2 * 60 * 60 * 1000

/**
 * Settles a Worker Run the Host lost when it stopped (`interrupted-by-host-loss`), like a failed
 * Run: a Worker on its task needs its parent, and new work the parent sent on top of an
 * unreviewed result tells it so. The update may wake the parent only while the Run's last
 * transcript entry is under `HOST_LOSS_WAKE_WINDOW_MS` old. Resolves to the parent to ask a wake
 * for, if any; a parent whose own Run the Host lost is never woken (its latest Run did not end).
 */
export function settleWorkerRunLostToHost(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: SessionId; readonly runId: RunId; readonly now: number },
) {
  return Effect.gen(function* () {
    const contract = yield* loadWorkerDelegation(sql, input.sessionId, input.runId)
    if (!contract) return undefined
    const activity = yield* sql<{ readonly last_activity_at: number }>`
      SELECT COALESCE(
        (SELECT MAX(nodes.timestamp_ms) FROM session_nodes AS nodes
          WHERE nodes.session_id = ${input.sessionId}),
        (SELECT runs.created_at FROM session_runs AS runs WHERE runs.id = ${input.runId}),
        0
      ) AS last_activity_at
    `
    const mayWake = input.now - (activity[0]?.last_activity_at ?? 0) < HOST_LOSS_WAKE_WINDOW_MS
    const settled = yield* settleUnsuccessfulWorker(sql, {
      contract,
      settlement: { ...input, terminalStatus: 'interrupted' },
      kind: 'run_lost',
      ended: 'was cut off when OpenWaggle closed',
      now: input.now,
      mayWake,
    })
    return mayWake ? settled?.orchestrationUpdate?.parentSessionId : undefined
  })
}

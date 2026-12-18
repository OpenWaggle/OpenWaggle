import * as SqlClient from 'effect/sql/SqlClient'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import { RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionHostRecoveryRepositoryError } from '../errors'
import { SessionHostRecoveryRepository } from '../ports/session-host-recovery-repository'
import { localUserFollowUpSql } from './sqlite-local-user-follow-up'
import { settleWorkerRunLostToHost } from './sqlite-worker-host-loss-settlement'

interface RunRow {
  readonly id: string
  readonly session_id: string
}

interface AuthorizationRequestRow {
  readonly id: string
}

interface PendingQueueRow {
  readonly session_id: string
}

interface PendingWorktreeRemovalRow {
  readonly id: string
  readonly working_path: string
}

interface PendingOperationRow {
  readonly id: number
  readonly caller_id: string
  readonly operation: string
  readonly target_scope: string
  readonly idempotency_key: string
  readonly request_json: string
  readonly status: 'pending' | 'completed'
}

const LIFECYCLE_OPERATIONS = new Set(['create', 'fork', 'launch', 'spawn'])

function hostLostOutcome(operation: PendingOperationRow) {
  return LIFECYCLE_OPERATIONS.has(operation.operation)
    ? {
        operation: operation.operation,
        effect: 'rejected',
        ...sessionHostRefusal('host_lost'),
        retryable: true,
      }
    : {
        operation: operation.operation,
        effect: 'rejected',
        sessionId: operation.target_scope,
        ...sessionHostRefusal('host_lost'),
      }
}

function findRunningPendingQueues(sql: SqlClient.SqlClient) {
  return sql<PendingQueueRow>`
    SELECT states.session_id
    FROM session_control_states AS states
    WHERE states.queue_state = ${'running'}
      AND EXISTS (
        SELECT 1 FROM session_follow_ups AS follow_ups
        WHERE follow_ups.session_id = states.session_id
      )
    ORDER BY states.session_id
  `
}

/**
 * A queue paused already keeps its reason, except a wait on agents' capacity: what it held now
 * waits for the person's Resume (ADR 0030, amended 2026-11-10).
 */
const RECOVERED_PAUSE_REASON_SQL = `CASE
  WHEN queue_state = 'paused' AND queue_pause_reason IS NOT 'parent-limit' THEN queue_pause_reason
  ELSE 'host-lost'
END`

function pauseRemainingPendingQueues(sql: SqlClient.SqlClient, now: number) {
  return sql`
    UPDATE session_control_states
    SET
      queue_state = ${'paused'},
      queue_pause_reason = ${'host-lost'},
      state_revision = state_revision + 1,
      queue_revision = queue_revision + 1,
      updated_at = ${now}
    WHERE queue_state = ${'running'}
      AND EXISTS (
        SELECT 1 FROM session_follow_ups AS follow_ups
        WHERE follow_ups.session_id = session_control_states.session_id
      )
  `
}

/**
 * An idle queue waiting on agents' capacity still holding the person's pending Follow-up kept it
 * for an edit or a failed Run's retry, both lost with the Host. Nothing delivers it now, so the
 * queue waits for the person's Resume like any queue the loss paused.
 */
function pausePersonFollowUpsPastCapacity(sql: SqlClient.SqlClient, now: number) {
  return sql`
    UPDATE session_control_states
    SET
      queue_pause_reason = ${'host-lost'},
      state_revision = state_revision + 1,
      queue_revision = queue_revision + 1,
      updated_at = ${now}
    WHERE queue_state = ${'paused'}
      AND queue_pause_reason = ${'parent-limit'}
      AND EXISTS (
        SELECT 1 FROM session_follow_ups AS follow_ups
        WHERE follow_ups.session_id = session_control_states.session_id
          AND follow_ups.delivery_state = ${'pending'}
          AND ${sql.literal(localUserFollowUpSql('follow_ups'))}
      )
  `
}

/**
 * A lost Worker Run tells its parent like a failed one (ADR 0030, amended 2026-12-14). Resolves
 * to the parents a recent loss may wake.
 */
function settleLostWorkerRuns(sql: SqlClient.SqlClient, runs: readonly RunRow[], now: number) {
  return Effect.forEach(runs, (run) =>
    settleWorkerRunLostToHost(sql, {
      sessionId: SessionId(run.session_id),
      runId: RunId(run.id),
      now,
    }),
  ).pipe(Effect.map((parents) => [...new Set(parents.filter((parent) => parent !== undefined))]))
}

function recoverAfterHostLoss(sql: SqlClient.SqlClient, now: number) {
  return sql
    .withTransaction(
      Effect.gen(function* () {
        const runs = yield* sql<RunRow>`
          SELECT id, session_id
          FROM session_runs
          WHERE status IN ('starting', 'active', 'stopping')
          ORDER BY created_at, id
        `
        const runIds = runs.map((run) => run.id)
        const pendingQueues = yield* findRunningPendingQueues(sql)
        const authorizationRequests =
          runIds.length > 0
            ? yield* sql<AuthorizationRequestRow>`
                SELECT id
                FROM session_authorization_requests
                WHERE status = 'pending'
                  AND run_id IN ${sql.in(runIds)}
                ORDER BY created_at, id
              `
            : []
        if (runIds.length > 0) {
          yield* sql`
            UPDATE session_control_states
            SET
              active_run_id = NULL,
              queue_pause_reason = ${sql.literal(RECOVERED_PAUSE_REASON_SQL)},
              queue_state = 'paused',
              state_revision = state_revision + 1,
              queue_revision = queue_revision + 1,
              updated_at = ${now}
            WHERE active_run_id IN ${sql.in(runIds)}
          `
          yield* sql`
            UPDATE session_authorization_requests
            SET
              status = 'denied',
              decision_reason = 'host_lost',
              decided_at = ${now}
            WHERE status = 'pending'
              AND run_id IN ${sql.in(runIds)}
          `
          yield* sql`
            UPDATE session_runs
            SET status = 'interrupted-by-host-loss', updated_at = ${now}
            WHERE id IN ${sql.in(runIds)}
          `
        }
        const wakeParents = yield* settleLostWorkerRuns(sql, runs, now)
        yield* pauseRemainingPendingQueues(sql, now)
        yield* pausePersonFollowUpsPastCapacity(sql, now)
        const pendingOperations = yield* sql<PendingOperationRow>`
          SELECT id, caller_id, operation, target_scope, idempotency_key, request_json, status
          FROM session_operations
          WHERE status = 'pending'
            OR (status = 'completed' AND operation = 'handoff' AND cleanup_json IS NOT NULL)
          ORDER BY created_at, id
        `
        const pendingHandoffs = pendingOperations.filter(
          (operation) => operation.operation === 'handoff',
        )
        /*
         * Only a removal sets `releasing`. One the Host lost is finalized like any other, bound or
         * not: archived Sessions keep their binding, so their Workspace goes back to `ready` and
         * is never left refusing every Run (ADR 0060).
         */
        const pendingWorktreeRemovals = yield* sql<PendingWorktreeRemovalRow>`
          SELECT resources.id, resources.working_path
          FROM workspace_resources AS resources
          WHERE resources.kind = ${'managed-worktree'}
            AND resources.lifecycle_state = ${'releasing'}
          ORDER BY resources.created_at, resources.id
        `
        const recoverableOperations = pendingOperations.filter(
          (operation) => operation.status === 'pending' && operation.operation !== 'handoff',
        )
        yield* Effect.forEach(
          recoverableOperations,
          (operation) =>
            sql`
            UPDATE session_operations SET
              status = ${'completed'},
              outcome_json = ${JSON.stringify(hostLostOutcome(operation))},
              updated_at = ${now}
            WHERE id = ${operation.id} AND status = ${'pending'}
          `,
        )
        return {
          interruptedRunIds: runIds,
          affectedSessionIds: [
            ...new Set([
              ...runs.map((run) => run.session_id),
              ...pendingQueues.map((queue) => queue.session_id),
            ]),
          ],
          ...(wakeParents.length > 0 ? { lostWorkerWakeParentIds: wakeParents } : {}),
          deniedAuthorizationRequestIds: authorizationRequests.map((request) => request.id),
          recoveredOperationIds: recoverableOperations.map((operation) => String(operation.id)),
          pendingHandoffs: pendingHandoffs.map((operation) => ({
            operationId: String(operation.id),
            callerId: operation.caller_id,
            idempotencyKey: operation.idempotency_key,
            requestJson: operation.request_json,
          })),
          pendingWorktreeRemovals: pendingWorktreeRemovals.map((removal) => ({
            resourceId: removal.id,
            workingPath: removal.working_path,
            createdReservation: removal.id.startsWith('worktree-removal:'),
          })),
        }
      }),
    )
    .pipe(
      Effect.mapError(
        (cause) =>
          new SessionHostRecoveryRepositoryError({ operation: 'recover-after-host-loss', cause }),
      ),
    )
}

export const SqliteSessionHostRecoveryRepositoryLive = Layer.effect(
  SessionHostRecoveryRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionHostRecoveryRepository.of({
      recoverAfterHostLoss: (now) => recoverAfterHostLoss(sql, now),
    })
  }),
)

import * as SqlClient from 'effect/sql/SqlClient'
import { canonicalJson } from '@shared/canonical-json'
import {
  type SessionHostRefusalCode,
  sessionHostRefusal,
} from '@shared/domain/session-host-refusals'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { SessionControlSessionState } from '../domain/session-control/message-aggregate'
import { SessionControlRepositoryError } from '../errors'
import {
  SessionControlRepository,
  type SessionControlRepositoryShape,
} from '../ports/session-control-repository'
import { applyCurrentFollowUpAuthorization } from './session-follow-up-authorization'
import { clearWorkerRequestOnAnswer } from './sqlite-delegation-attention'
import { startsHiveWake } from './sqlite-hive-wake-admission'
import { persistAndRecordStop } from './sqlite-run-interrupter'
import { decodeStoredSessionControlMutationOutcome } from './sqlite-session-control-outcome-decoder'
import { admittedMutationDecision } from './sqlite-session-control-run-admission'
import { loadSessionControlState } from './sqlite-session-control-state'
import { reservedFollowUpIds } from './sqlite-session-follow-up-reservation'
import { liveSessionAuthorityBlockReason } from './sqlite-session-live-authority'

interface SessionOperationRow {
  readonly request_json: string
  readonly status: 'pending' | 'completed'
  readonly outcome_json: string | null
}

function repositoryError(operation: string, cause: unknown) {
  return new SessionControlRepositoryError({ operation, cause })
}

function isQueueMutation(operation: string) {
  return (
    operation === 'queue-withdraw' ||
    operation === 'queue-reorder' ||
    operation === 'queue-pause' ||
    operation === 'queue-resume' ||
    operation === 'queue-adopt' ||
    operation === 'queue-edit-begin'
  )
}

/** A mutation the Session Host refused before deciding it, with the refusal's kind. */
function refusedMutation<Operation extends string>(
  operation: Operation,
  sessionId: string,
  code: SessionHostRefusalCode,
) {
  return {
    accepted: false,
    outcome: { operation, effect: 'rejected', sessionId, ...sessionHostRefusal(code) },
  } as const
}

function reservedQueueMutationRejection(
  sql: SqlClient.SqlClient,
  operation: string,
  sessionId: string,
) {
  if (!isQueueMutation(operation)) return Effect.succeed(undefined)
  return reservedFollowUpIds(sql, sessionId).pipe(
    Effect.map((reservedIds) =>
      reservedIds.size === 0
        ? undefined
        : refusedMutation(operation, sessionId, 'follow_up_reserved'),
    ),
  )
}

function replayExistingOperation(input: {
  readonly existing: SessionOperationRow
  readonly requestJson: string
  readonly operation: string
  readonly targetScope: string
  readonly idempotencyKey: string
}) {
  if (input.existing.request_json !== input.requestJson) {
    return Effect.fail(
      repositoryError('idempotency-key-reused', {
        operation: input.operation,
        targetScope: input.targetScope,
        idempotencyKey: input.idempotencyKey,
      }),
    )
  }
  return Effect.try({
    try: () => {
      if (input.existing.status !== 'completed' || input.existing.outcome_json === null) {
        throw new Error('A synchronous mutation cannot replay a pending operation.')
      }
      return {
        replayed: true,
        outcome: decodeStoredSessionControlMutationOutcome(input.existing.outcome_json),
      } as const
    },
    catch: (cause) => repositoryError('decode-idempotent-outcome', cause),
  })
}

function loadExistingOperation(
  sql: SqlClient.SqlClient,
  input: {
    readonly callerId: string
    readonly operation: string
    readonly targetScope: string
    readonly idempotencyKey: string
  },
) {
  return sql<SessionOperationRow>`
    SELECT request_json, status, outcome_json
    FROM session_operations
    WHERE caller_id = ${input.callerId}
      AND operation = ${input.operation}
      AND target_scope = ${input.targetScope}
      AND idempotency_key = ${input.idempotencyKey}
    LIMIT 1
  `
}

/**
 * Resumption re-checks the head's authorization before it can start it. The check may change the
 * head and bump revisions, but the caller's expected queue revision names the stored queue, so it
 * is guarded against the stored revisions; the decision's own increment covers the change.
 */
function withCurrentHeadAuthorization(sql: SqlClient.SqlClient, state: SessionControlSessionState) {
  return applyCurrentFollowUpAuthorization(sql, state).pipe(
    Effect.map((authorized) => ({
      ...authorized,
      revision: state.revision,
      followUpQueue: { ...authorized.followUpQueue, revision: state.followUpQueue.revision },
    })),
  )
}

/** Whether this mutation queues or starts a Host-authored Visualization check fix Follow-up. */
function isHostVisualizationCheckMutation(
  state: SessionControlSessionState,
  nextState: SessionControlSessionState,
  startsNewRun: boolean,
) {
  if (startsNewRun && nextState.run.state === 'starting') {
    if (nextState.run.intent.visualizationCheck !== undefined) return true
  }
  const previousIds = new Set(state.followUpQueue.items.map((item) => item.id))
  return nextState.followUpQueue.items.some(
    (item) => !previousIds.has(item.id) && item.intent.visualizationCheck !== undefined,
  )
}

function executeMutation(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionControlRepositoryShape['executeMutation']>[0],
) {
  const { operation, sessionId: targetScope } = input.request.command
  const requestJson = canonicalJson(input.request.command)

  return sql
    .withTransaction(
      Effect.gen(function* () {
        const existingRows = yield* loadExistingOperation(sql, {
          callerId: input.callerId,
          operation,
          targetScope,
          idempotencyKey: input.request.idempotencyKey,
        })
        const existing = existingRows[0]
        if (existing) {
          const replay = yield* replayExistingOperation({
            existing,
            requestJson,
            operation,
            targetScope,
            idempotencyKey: input.request.idempotencyKey,
          })
          if (!input.validateReplay) return replay
          const current = yield* loadSessionControlState(sql, targetScope)
          return { ...replay, outcome: input.validateReplay(replay.outcome, current) }
        }

        const loadedState = yield* loadSessionControlState(sql, targetScope)
        const state =
          operation === 'queue-resume'
            ? yield* withCurrentHeadAuthorization(sql, loadedState)
            : loadedState
        const authorityBlock = yield* liveSessionAuthorityBlockReason(sql, input.callerId)
        const reservationBlock = yield* reservedQueueMutationRejection(sql, operation, targetScope)
        const decision = reservationBlock
          ? reservationBlock
          : authorityBlock
            ? refusedMutation(operation, targetScope, authorityBlock)
            : input.decide(state)
        const now = Date.now()
        const startsNewRun =
          decision.accepted && state.run.state === 'idle' && decision.state.run.state === 'starting'
        // This mutation starts the wake; any other one landing while a wake starts is ordinary.
        const startsWake = startsNewRun && startsHiveWake(decision.state)
        const admittedDecision = yield* admittedMutationDecision(sql, {
          decision,
          startsNewRun,
          startsWake,
          callerId: input.callerId,
          operation,
          idempotencyKey: input.request.idempotencyKey,
          targetScope,
          nextRunId: input.nextRunId,
          hostRunCeiling: input.hostRunCeiling ?? DEFAULT_SETTINGS.sessionHostRunCeiling,
        })
        if (admittedDecision.accepted) {
          yield* persistAndRecordStop(sql, state, admittedDecision.state, input.callerId, now)
          // A Hive wake or Visualization check fix is the Host acting for the caller, not the
          // parent answering a Worker.
          const isHostVisualizationCheck = isHostVisualizationCheckMutation(
            state,
            admittedDecision.state,
            startsNewRun,
          )
          if (!startsWake && !isHostVisualizationCheck) {
            yield* clearWorkerRequestOnAnswer(sql, {
              workerSessionId: targetScope,
              callerId: input.callerId,
              operation,
              idempotencyKey: input.request.idempotencyKey,
              now,
            })
          }
        }
        yield* sql`
        INSERT INTO session_operations (
          caller_id,
          operation,
          target_scope,
          idempotency_key,
          request_json,
          status,
          outcome_json,
          created_at,
          updated_at
        )
        VALUES (
          ${input.callerId},
          ${operation},
          ${targetScope},
          ${input.request.idempotencyKey},
          ${requestJson},
          ${'completed'},
          ${JSON.stringify(admittedDecision.outcome)},
          ${now},
          ${now}
        )
      `
        return { replayed: false, outcome: admittedDecision.outcome }
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof SessionControlRepositoryError
          ? cause
          : repositoryError('execute-mutation', cause),
      ),
    )
}

export const SqliteSessionControlRepositoryLive = Layer.effect(
  SessionControlRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionControlRepository.of({
      executeMutation: (input) => executeMutation(sql, input),
    })
  }),
)

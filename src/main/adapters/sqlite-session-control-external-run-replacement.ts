import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import type { SessionControlRunIntent } from '../domain/session-control/message-aggregate'
import { replaceWithExternalSessionRun } from '../domain/session-control/run-lifecycle'
import { SessionControlRepositoryError } from '../errors'
import { createLogger } from '../logger'
import type { SessionControlRunLifecycleRepositoryShape } from '../ports/session-control-run-lifecycle-repository'
import { loadSessionControlState, persistSessionControlState } from './sqlite-session-control-state'
import { reservedFollowUpIds } from './sqlite-session-follow-up-reservation'
import { workerRunAdmissionRefusal } from './sqlite-worker-run-admission'

const logger = createLogger('session-host/run-interruption')

function repositoryError(operation: string, cause: unknown) {
  return new SessionControlRepositoryError({ operation, cause })
}

/**
 * An external Run (an explicit Waggle command's Run) follows the same capacity rule as any other:
 * only agents' work can be refused, in an agent-made Session or in one the person made, never a
 * Run the person starts.
 */
export function externalRunAdmission(
  sql: SqlClient.SqlClient,
  input: {
    readonly sessionId: SessionId
    readonly intent: SessionControlRunIntent
    readonly hostRunCeiling?: number
  },
) {
  return Effect.gen(function* () {
    const { callerId, idempotencyKey, hiveWake } = input.intent
    const refusal = yield* workerRunAdmissionRefusal(sql, {
      sessionId: input.sessionId,
      caller: { callerId, idempotencyKey, ...(hiveWake ? { hiveWake } : {}) },
      hostRunCeiling: input.hostRunCeiling ?? DEFAULT_SETTINGS.sessionHostRunCeiling,
    })
    return refusal ? ({ accepted: false, code: refusal } as const) : undefined
  })
}

export function replaceWithExternal(
  sql: SqlClient.SqlClient,
  input: Parameters<
    NonNullable<SessionControlRunLifecycleRepositoryShape['replaceWithExternal']>
  >[0],
) {
  let replacedRun: { readonly runId: string; readonly previousState: string } | undefined
  return sql
    .withTransaction(
      Effect.gen(function* () {
        replacedRun = undefined
        const state = yield* loadSessionControlState(sql, input.sessionId)
        const replaced = replaceWithExternalSessionRun(
          state,
          input.previousRunId,
          input.runId,
          input.intent,
        )
        if (!replaced.accepted) return replaced
        // Like a replacement through Session Control: a promotion waiting for Pi to incorporate
        // its steer must complete into the Run it was promoted into, or the steered Follow-up
        // stays queued and is delivered again after the replacing Run.
        if (
          state.run.state !== 'idle' &&
          (yield* reservedFollowUpIds(sql, input.sessionId)).size > 0
        ) {
          return { accepted: false, code: 'follow_up_reserved' } as const
        }
        if (state.run.state === 'idle') {
          const admission = yield* externalRunAdmission(sql, input)
          if (admission) return admission
        }
        const now = Date.now()
        if (state.run.state !== 'idle') {
          yield* sql`
            UPDATE session_runs SET status = ${'interrupted'}, updated_at = ${now}
            WHERE id = ${state.run.runId} AND session_id = ${input.sessionId}
          `
          replacedRun = { runId: state.run.runId, previousState: state.run.state }
        }
        yield* persistSessionControlState(sql, replaced.state, now)
        return {
          accepted: true,
          stateRevision: replaced.state.revision,
          intent: input.intent,
        } as const
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof SessionControlRepositoryError
          ? cause
          : repositoryError('replace-with-external-run', cause),
      ),
      // Every stop is logged with its cause (#667), once the replacement committed.
      Effect.tap((result) =>
        Effect.sync(() => {
          if (!result.accepted || replacedRun === undefined) return
          logger.info('Run replaced by an external Run', {
            sessionId: input.sessionId,
            ...replacedRun,
            callerId: input.intent.callerId,
          })
        }),
      ),
    )
}

import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { SessionControlSessionState } from '../domain/session-control/message-aggregate'
import { HOST_SHUTDOWN_CALLER_ID } from '../domain/session-control/root-session-project-reach'
import { createLogger } from '../logger'
import { persistSessionControlState } from './sqlite-session-control-state'

const logger = createLogger('session-host/run-interruption')

/** The Run a mutation stops, when it found that Run active or starting; otherwise undefined. */
function stoppedRunId(before: SessionControlSessionState, after: SessionControlSessionState) {
  if (after.run.state !== 'stopping') return undefined
  if (before.run.state !== 'active' && before.run.state !== 'starting') return undefined
  return before.run.runId === after.run.runId ? after.run.runId : undefined
}

/**
 * Logs who stopped a Run (#667): the Host stores it on the Run, but nothing said so when it
 * happened, so a stopped Run read like a crash in the logs.
 */
function logRunStop(input: {
  readonly before: SessionControlSessionState
  readonly after: SessionControlSessionState
  readonly callerId: string
}) {
  const runId = stoppedRunId(input.before, input.after)
  if (runId === undefined) return
  logger.info('Run stop requested', {
    sessionId: input.after.sessionId,
    runId,
    callerId: input.callerId,
    previousState: input.before.run.state,
  })
}

/**
 * Records who stopped a Run, when a Session Control mutation moves it to `stopping`. An
 * interrupted Worker Run's orchestration update names that caller as its cause
 * (`sqlite-hive-wake-trigger-authority.ts`), not whoever started the Run: a client that may only
 * interrupt a Worker must not wake its parent through it. The first stop wins.
 */
export function recordRunInterrupter(
  sql: SqlClient.SqlClient,
  input: {
    readonly before: SessionControlSessionState
    readonly after: SessionControlSessionState
    readonly callerId: string
  },
) {
  const { before, after } = input
  // The Host's own shutdown stop leaves the cause with whoever started the Run.
  if (input.callerId === HOST_SHUTDOWN_CALLER_ID) return Effect.void
  const runId = stoppedRunId(before, after)
  if (runId === undefined) return Effect.void
  return sql`
    UPDATE session_runs SET interrupted_by_caller_id = ${input.callerId}
    WHERE id = ${runId} AND session_id = ${after.sessionId}
      AND interrupted_by_caller_id IS NULL
  `.pipe(Effect.asVoid)
}

/** Persists a mutation's new state, and records and logs who stopped a Run it stopped. */
export function persistAndRecordStop(
  sql: SqlClient.SqlClient,
  before: SessionControlSessionState,
  after: SessionControlSessionState,
  callerId: string,
  now: number,
) {
  return persistSessionControlState(sql, after, now).pipe(
    Effect.andThen(recordRunInterrupter(sql, { before, after, callerId })),
    Effect.tap(() => Effect.sync(() => logRunStop({ before, after, callerId }))),
  )
}

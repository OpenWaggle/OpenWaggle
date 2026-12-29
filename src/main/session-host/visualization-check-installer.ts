import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { messageCallerBlockReason } from '../adapters/session-follow-up-authorization'
import { checkVisualizationsAfterRun } from '../application/visualization-check-after-run'
import {
  installVisualizationCheckHandler,
  type VisualizationCheckRequest,
} from '../application/visualization-check-request'
import { runInitiatorCeiling } from './session-agent-run-ceiling'
import { tryGetSessionHostEventRuntime } from './session-host-events'

const SESSION_HOST_SHUTTING_DOWN = 'the Session Host is shutting down'
const SESSION_NOT_ACTIVE = 'the Session is archived or gone'
const RUN_NARROWED = 'the checked Run ran in a narrower mode than a Follow-up can carry'

type VisualizationCheckDependencies =
  | Effect.Services<ReturnType<typeof checkVisualizationsAfterRun>>
  | SqlClient.SqlClient

function isDraining() {
  return tryGetSessionHostEventRuntime()?.liveness.isDraining() === true
}

/**
 * The fix Follow-up acts for the caller of the Run whose reply was checked, as a Hive wake does
 * (ADR 0030): that caller's authority is checked again as Follow-up delivery checks it, and a
 * draining Host queues nothing.
 */
export function visualizationCheckBlockReason(request: VisualizationCheckRequest) {
  return Effect.gen(function* () {
    if (isDraining()) return SESSION_HOST_SHUTTING_DOWN
    const sql = yield* SqlClient.SqlClient
    const { sessionId, callerId, runId } = request
    const rows = yield* sql<{ readonly archived: number }>`
      SELECT archived FROM sessions WHERE id = ${sessionId} LIMIT 1
    `
    if (rows[0]?.archived !== 0) return SESSION_NOT_ACTIVE
    const blocked = yield* messageCallerBlockReason(sql, sessionId, callerId)
    if (blocked) return blocked
    // The fix is a Follow-up, which carries no Run mode: it must not give a Run that a narrower
    // caller started more than that caller may do (as a Hive wake keeps its narrowing).
    if (request.runAuthorizationOverride === 'ask-for-approval') return RUN_NARROWED
    const ceiling = yield* runInitiatorCeiling(sql, sessionId, runId)
    return ceiling === 'ask-for-approval' ? RUN_NARROWED : undefined
  })
}

/**
 * Installs the Session Host's Visualization check handler (`visualization-check-request.ts`). Each
 * check runs in the background, so Run settlement and the queue never wait on it.
 */
export const installVisualizationCheck = Effect.gen(function* () {
  const context = yield* Effect.context<VisualizationCheckDependencies>()
  const release = installVisualizationCheckHandler((request) => {
    if (isDraining()) return
    Effect.runFork(
      checkVisualizationsAfterRun(request, (input) =>
        visualizationCheckBlockReason(input).pipe(Effect.provide(context)),
      ).pipe(Effect.provide(context)),
    )
  })
  yield* Effect.addFinalizer(() => Effect.sync(release))
})

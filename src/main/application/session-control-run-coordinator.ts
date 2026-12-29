import { RunId, type SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { SessionControlIdentityService } from '../ports/session-control-identity-service'
import {
  type SessionControlRunExecutionResult,
  SessionControlRunExecutor,
} from '../ports/session-control-run-executor'
import { SessionControlRunLifecycleRepository } from '../ports/session-control-run-lifecycle-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  type ActiveSessionRunReservation,
  hasClaimedSessionWriterSuccessor,
  reserveActiveSessionRun,
} from './active-session-runs'
import { requestHiveParentWake } from './hive-parent-wake-request'
import { requestHiveWorkerCleanup } from './hive-worker-cleanup-request'
import { reportRunExecutorFailure } from './host-error-report'
import { publishHostDelegationChange } from './session-control-event-projection'
import { acquireSessionHostRunLease, type SessionHostRunLease } from './session-host-run-admission'
import { requestVisualizationCheckForRun } from './visualization-check-request'
import { settleWithUndeliveredSteers } from './undelivered-steering-settlement'
import { signalWorkerSettlement } from './worker-settlement-signals'
import {
  recordRunFinishedForUsageStatistics,
  recordRunStartedForUsageStatistics,
} from './usage-statistics-recording'

export interface CoordinateSessionRunsInput {
  readonly sessionId: SessionId
  readonly startingRunId: RunId
  readonly initialReservation?: ActiveSessionRunReservation
  readonly lease?: SessionHostRunLease
}

export interface CoordinatedRunResult {
  readonly runId: RunId
  readonly terminalStatus:
    | 'completed'
    | 'failed'
    | 'interrupted'
    | 'interrupted-by-interaction-timeout'
}

export function coordinateSessionRuns(input: CoordinateSessionRunsInput) {
  return Effect.gen(function* () {
    const lease = input.lease ?? (yield* acquireSessionHostRunLease('run'))
    return yield* coordinateLiveSessionRuns(input).pipe(Effect.ensuring(Effect.sync(lease.release)))
  })
}

function coordinateLiveSessionRuns(input: CoordinateSessionRunsInput) {
  return Effect.gen(function* () {
    const identities = yield* SessionControlIdentityService
    const lifecycle = yield* SessionControlRunLifecycleRepository
    const executor = yield* SessionControlRunExecutor
    const results: CoordinatedRunResult[] = []
    let runId = input.startingRunId
    let initialReservation = input.initialReservation

    while (true) {
      const reservation = initialReservation ?? reserveActiveSessionRun(input.sessionId, runId)
      initialReservation = undefined
      let settledExecution: SessionControlRunExecutionResult | undefined
      let hiveWake = false
      let finishedRun: Parameters<typeof requestVisualizationCheckForRun>[0] | undefined
      const settlement = yield* Effect.gen(function* () {
        const activation = yield* lifecycle.activate({ sessionId: input.sessionId, runId })
        if (!activation.accepted && !reservation.controller.signal.aborted) return undefined
        if (activation.accepted) {
          hiveWake = activation.intent.hiveWake === true
          publishSessionHostEvent({
            kind: 'session-state-changed',
            sessionId: input.sessionId,
            stateRevision: activation.stateRevision,
            operation: 'run-activated',
          })
          publishHostDelegationChange(activation.attentionCleared)
          publishHostDelegationChange(activation.delegationReopened)
          yield* recordRunStartedForUsageStatistics({
            sessionId: input.sessionId,
            runId,
            intent: activation.intent,
          })
        }

        const execution: SessionControlRunExecutionResult = activation.accepted
          ? yield* executor
              .execute({
                sessionId: input.sessionId,
                runId,
                intent: activation.intent,
                controller: reservation.controller,
              })
              .pipe(
                Effect.catch((cause) =>
                  Effect.sync(() => {
                    reportRunExecutorFailure(cause)
                    return { terminalStatus: 'failed' as const }
                  }),
                ),
              )
          : { terminalStatus: 'interrupted' as const }
        results.push({ runId, terminalStatus: execution.terminalStatus })
        settledExecution = execution
        if (activation.accepted) {
          yield* recordRunFinishedForUsageStatistics({
            runId,
            intent: activation.intent,
            terminalStatus: execution.terminalStatus,
          })
          finishedRun = { sessionId: input.sessionId, runId, intent: activation.intent, execution }
        }

        const nextRunId = yield* identities.nextRunId
        return yield* settleWithUndeliveredSteers({
          sessionId: input.sessionId,
          runId,
          settle: (undeliveredSteers) =>
            lifecycle.settle({
              sessionId: input.sessionId,
              runId,
              nextRunId,
              terminalStatus: execution.terminalStatus,
              ...(execution.terminalEventAt === undefined
                ? {}
                : { terminalEventAt: execution.terminalEventAt }),
              suppressFollowUpScheduling: hasClaimedSessionWriterSuccessor(input.sessionId, runId),
              ...(execution.finalResponse ? { finalResponse: execution.finalResponse } : {}),
              ...(undeliveredSteers.length > 0 ? { undeliveredSteers } : {}),
            }),
        })
      }).pipe(Effect.ensuring(Effect.sync(reservation.release)))
      if (!settlement) return results
      if (settlement.accepted) {
        publishSessionHostEvent({
          kind: 'session-state-changed',
          sessionId: input.sessionId,
          stateRevision: settlement.stateRevision,
          operation: settlement.scheduled ? 'follow-up-started' : 'run-settled',
          // Which Run settled and how, so a client credits the completion to that Run's send.
          runId,
          ...(settledExecution
            ? {
                terminalStatus: settledExecution.terminalStatus,
                ...(settledExecution.failure ? { failureCode: settledExecution.failure.code } : {}),
              }
            : {}),
          ...(hiveWake ? { hiveWake: true as const } : {}),
        })
        yield* signalWorkerSettlement(settlement)
        // After settlement, so the check never delays the Run or the queue (ADR 0111): the Host
        // checks the visualizations the reply references, and ends the "Fixing…" of an automatic
        // fix Run's sources.
        if (finishedRun) yield* requestVisualizationCheckForRun(finishedRun)
      }
      if (!settlement.accepted) return results
      if (!settlement.scheduled) {
        // Hive cleanup trigger: the Session settled with nothing scheduled. It may be a finished
        // Worker, or a parent whose accepted/cancelled Workers can now be archived.
        yield* requestHiveWorkerCleanup(input.sessionId)
        // Hive wake trigger: as a parent, Worker updates may have reached this Run after its last
        // model request, so no request saw them and they are still pending.
        yield* requestHiveParentWake({ parentSessionId: input.sessionId })
        return results
      }
      runId = RunId(settlement.scheduled.runId)
    }
  })
}

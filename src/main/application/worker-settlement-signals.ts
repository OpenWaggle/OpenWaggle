import * as Effect from 'effect/Effect'
import type { SessionControlRunSettlementResult } from '../ports/session-control-run-lifecycle-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  notifyParentOfOrchestrationUpdates,
  requestHiveWakesForReports,
} from './hive-parent-wake-request'
import { HOST_INVARIANTS, reportHostInvariantViolation } from './host-error-report'

/**
 * What a settled Run tells its Hive, for both Run coordinators: the parent's list refreshes when
 * the Delegation changed, the parent gets the Worker's update (or a wake), a broken Hive rule is
 * reported (ADR 0030, amended 2026-12-14), and reports from a Worker whose result is in may wake.
 */
export function signalWorkerSettlement(
  settlement: Extract<SessionControlRunSettlementResult, { readonly accepted: true }>,
) {
  return Effect.gen(function* () {
    if (settlement.delegationUpdate) {
      publishSessionHostEvent({
        kind: 'session-list-changed',
        sessionId: settlement.delegationUpdate.parentSessionId,
        change: 'updated',
      })
    }
    if (settlement.orchestrationUpdate) {
      yield* notifyParentOfOrchestrationUpdates(settlement.orchestrationUpdate.parentSessionId)
    }
    if (settlement.parentRunUnsignalled) {
      reportHostInvariantViolation(HOST_INVARIANTS.workerRunUnsignalled)
    }
    yield* requestHiveWakesForReports(settlement.reportWakeTargets)
  })
}

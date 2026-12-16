import * as Effect from 'effect/Effect'
import { SessionOrchestrationUpdateDeliveryService } from '../ports/session-orchestration-update-delivery-service'
import type { HiveParentWakeQuery } from '../ports/session-orchestration-update-repository'

/**
 * Asking for a Hive wake (`hive-parent-wake.ts`). Kept apart from the wake itself, which starts
 * Runs through Session Control, so Run coordination can ask without importing that module.
 */
export type HiveParentWakeRequest = HiveParentWakeQuery

let installedHandler: ((request: HiveParentWakeRequest) => void) | null = null
const wakesAwaitingHandler = new Set<string>()

/**
 * The Session Host installs the handler that runs wakes (`hive-parent-wake-installer.ts`). Wakes
 * that startup recovery asked for before it ran are requested then.
 */
export function installHiveParentWakeHandler(handler: (request: HiveParentWakeRequest) => void) {
  installedHandler = handler
  const awaiting = [...wakesAwaitingHandler]
  wakesAwaitingHandler.clear()
  for (const parentSessionId of awaiting) handler({ parentSessionId })
  return () => {
    if (installedHandler === handler) installedHandler = null
  }
}

/**
 * Startup recovery found Worker Runs the Host lost (ADR 0030, amended 2026-12-14). Recovery runs
 * before the Host installs the wake handler, so these wait for it instead of being dropped.
 */
export function requestHiveParentWakesAfterRecovery(parentSessionIds: readonly string[]) {
  return Effect.sync(() => {
    for (const parentSessionId of parentSessionIds) {
      if (installedHandler) installedHandler({ parentSessionId })
      else wakesAwaitingHandler.add(parentSessionId)
    }
  })
}

/** Ask the Host to wake `parentSessionId` if it needs it. Never blocks and never fails. */
export function requestHiveParentWake(request: HiveParentWakeRequest) {
  return Effect.sync(() => installedHandler?.(request))
}

/**
 * A Worker Run whose result was already in ended after it reported to its parent or Queen. Its end
 * records no Worker update, so those reports are what may wake them (`sqlite-hive-report-wake.ts`).
 */
export function requestHiveWakesForReports(targets: readonly string[] | undefined) {
  return Effect.forEach(targets ?? [], (parentSessionId) =>
    requestHiveParentWake({ parentSessionId }),
  ).pipe(Effect.asVoid)
}

/**
 * A Worker update was recorded for `parentSessionId`: deliver it to the parent's active Run, or
 * ask for a wake when no Run took it. The wake acts only on updates whose recorded cause may wake
 * the parent (`sqlite-hive-wake-trigger-authority.ts`).
 */
export function notifyParentOfOrchestrationUpdates(parentSessionId: string) {
  return Effect.gen(function* () {
    const delivery = yield* SessionOrchestrationUpdateDeliveryService
    const delivered = yield* delivery.deliverPendingToActiveRun({ parentSessionId })
    if (!delivered) yield* requestHiveParentWake({ parentSessionId })
  })
}

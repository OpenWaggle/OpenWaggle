import type { DesktopServiceRequest } from '@shared/types/desktop-service'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { isDesktopServiceCaller } from '../application/desktop-service-request-dispatcher'

/**
 * The `desktop-service-v1` operations a draining Session Host still answers for the desktop app,
 * so a Run the drain waits for keeps its browser tabs until it ends (ADR 0079). None starts work
 * for the Host: the app only answers the commands the Host's own work sends it.
 * `drain-decisions/desktop-service.ts` gives the reason for each.
 */
const ADMITTED_WHILE_DRAINING = {
  register: true,
  recoverOwner: true,
  ready: true,
  poll: true,
  heartbeat: true,
  complete: true,
  acknowledgeReleased: true,
  prepareDisconnect: true,
  resumeDesktop: true,
  disconnect: true,
  markClosed: true,
} as const satisfies Record<DesktopServiceRequest['operation'], boolean>

/** A poll waits up to five seconds and both keep the lease; neither is work a drain waits for. */
const LEASE_OPERATIONS: ReadonlySet<string> = new Set(['poll', 'heartbeat'])

function field(value: unknown, key: string) {
  const result: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
  return result
}

function desktopServiceOperation(payload: unknown) {
  if (field(payload, 'contract') !== 'desktop-service-v1') return null
  const operation = field(field(payload, 'request'), 'operation')
  return typeof operation === 'string' && Object.hasOwn(ADMITTED_WHILE_DRAINING, operation)
    ? operation
    : null
}

export function isDesktopServiceAdmittedWhileDraining(
  payload: unknown,
  caller: LocalSessionCallerIdentity,
) {
  const operation = desktopServiceOperation(payload)
  if (operation === null || !isDesktopServiceCaller(caller)) return false
  return Reflect.get(ADMITTED_WHILE_DRAINING, operation) === true
}

/** The liveness a command holds while it runs: a lease poll or heartbeat holds no drain open. */
export function commandLivenessKind(payload: unknown) {
  const operation = desktopServiceOperation(payload)
  return operation !== null && LEASE_OPERATIONS.has(operation) ? 'desktop-lease' : 'operation'
}

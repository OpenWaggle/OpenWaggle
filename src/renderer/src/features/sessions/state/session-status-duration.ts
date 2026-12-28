import type { SessionId } from '@shared/types/brand'
import { type SessionStatus, TERMINAL_STATUSES } from '@shared/types/session-status'

const IN_FLIGHT_STATUSES: ReadonlySet<SessionStatus> = new Set<SessionStatus>([
  'working',
  'connecting',
  'waggle-running',
])

export function nextRunDurationMaps(input: {
  readonly id: SessionId
  readonly previousStatus: SessionStatus
  readonly nextStatus: SessionStatus
  readonly runStartedAt: Map<SessionId, number>
  readonly lastTurnDurationMs: Map<SessionId, number>
  readonly sourceUpdatedAt?: number
}) {
  const isInFlight = IN_FLIGHT_STATUSES.has(input.nextStatus)
  if (isInFlight && !input.runStartedAt.has(input.id)) {
    const runStartedAt = new Map(input.runStartedAt)
    const now = Date.now()
    const startedAt =
      input.sourceUpdatedAt !== undefined && input.sourceUpdatedAt > 0
        ? Math.min(input.sourceUpdatedAt, now)
        : now
    runStartedAt.set(input.id, startedAt)
    if (input.lastTurnDurationMs.has(input.id)) {
      const lastTurnDurationMs = new Map(input.lastTurnDurationMs)
      lastTurnDurationMs.delete(input.id)
      return { runStartedAt, lastTurnDurationMs }
    }
    return { runStartedAt }
  }
  if (isInFlight || !input.runStartedAt.has(input.id)) return {}

  const started = input.runStartedAt.get(input.id)
  const runStartedAt = new Map(input.runStartedAt)
  runStartedAt.delete(input.id)

  if (
    TERMINAL_STATUSES.has(input.nextStatus) &&
    started !== undefined &&
    IN_FLIGHT_STATUSES.has(input.previousStatus)
  ) {
    const lastTurnDurationMs = new Map(input.lastTurnDurationMs)
    lastTurnDurationMs.set(input.id, Math.max(0, Date.now() - started))
    return { runStartedAt, lastTurnDurationMs }
  }
  return { runStartedAt }
}

export function syncHydratedRunStart(
  runStartedAt: Map<SessionId, number>,
  lastTurnDurationMs: Map<SessionId, number>,
  sessionId: SessionId,
  status: SessionStatus,
  fallbackStartedAt: number,
) {
  if (IN_FLIGHT_STATUSES.has(status)) {
    const clearedDuration = lastTurnDurationMs.delete(sessionId)
    if (runStartedAt.has(sessionId)) return clearedDuration
    runStartedAt.set(sessionId, fallbackStartedAt)
    return true
  }
  const started = runStartedAt.get(sessionId)
  if (started === undefined) return false
  runStartedAt.delete(sessionId)
  if (TERMINAL_STATUSES.has(status)) {
    const endAt = fallbackStartedAt >= started ? fallbackStartedAt : Date.now()
    lastTurnDurationMs.set(sessionId, Math.max(0, endAt - started))
  }
  return true
}

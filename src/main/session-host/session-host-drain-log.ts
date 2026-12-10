import type { SessionHostDrainObservation } from '../application/session-host-liveness-kinds'
import { createLogger } from '../logger'

const logger = createLogger('session-host/drain')

/**
 * One line per stop request and one when the drain lets the Host stop, each with the holds by
 * kind, so a Host log shows which Host a `host stop` reached and what kept it running.
 */
export function logSessionHostDrain(hostInstanceId: string) {
  return (observation: SessionHostDrainObservation) => {
    const holds = observation.holds.map(({ kind, count }) => `${kind}=${String(count)}`).join(' ')
    if (observation.step === 'requested') {
      logger.info('Session Host drain requested', {
        hostInstanceId,
        reason: observation.reason,
        deadlineMs: observation.deadlineMs,
        holds,
      })
      return
    }
    logger.info('Session Host drained; stopping', {
      hostInstanceId,
      reason: observation.reason,
      holds,
    })
  }
}

/** The Host a log's later lines belong to, with its process id. */
export function logSessionHostListening(hostInstanceId: string) {
  logger.info('Session Host listening', { hostInstanceId, processId: process.pid })
}

import * as Effect from 'effect/Effect'
import {
  mayChangeWorkerRuns,
  refreshHiveAncestors,
  refreshHiveAncestorsSince,
} from '../application/hive-ancestor-refresh'
import { createLogger } from '../logger'
import { forkHostEventSubscriber } from './host-event-subscriber-loop'
import { publishSessionHostEvent, tryGetSessionHostEventRuntime } from './session-host-events'

const logger = createLogger('hive-ancestor-refresh')

/**
 * Keeps every parent's Running Workers current in the windows (ADR 0065): reads the Host's own
 * events and, when a Run may have started or settled, republishes each ancestor's catalog entry.
 */
export const runHiveAncestorRefreshBackground = Effect.gen(function* () {
  const eventRuntime = tryGetSessionHostEventRuntime()
  if (!eventRuntime) return
  const hostStartedAt = Math.floor(performance.timeOrigin)
  yield* forkHostEventSubscriber({
    eventHub: eventRuntime.eventHub,
    accepts: (event) => mayChangeWorkerRuns(event.payload),
    hostStartedAt,
    onEvent: (event) =>
      refreshHiveAncestors(event.payload, publishSessionHostEvent).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            logger.warn('Could not refresh the Hive ancestors of a Session', {
              cause: String(cause),
            }),
          ),
        ),
      ),
    onCanonicalResync: ({ since }) =>
      refreshHiveAncestorsSince(since, publishSessionHostEvent).pipe(
        Effect.map((refreshedAncestors) => ({ refreshedAncestors })),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            logger.warn('Could not resynchronize Hive ancestors after missed Host events', {
              cause: String(cause),
            })
            return { refreshedAncestors: 0 }
          }),
        ),
      ),
    onRecovered: (recovery) => {
      if (recovery.recoveredVia === 'cursor-replay') {
        logger.warn('The Hive ancestor refresh missed Host events', {
          reason: recovery.reason,
          consecutiveResyncs: recovery.consecutiveResyncs,
          recoveredVia: recovery.recoveredVia,
        })
        return
      }
      logger.warn('The Hive ancestor refresh missed Host events', {
        reason: recovery.reason,
        consecutiveResyncs: recovery.consecutiveResyncs,
        recoveredVia: recovery.recoveredVia,
        ...recovery.counts,
      })
    },
  })
})

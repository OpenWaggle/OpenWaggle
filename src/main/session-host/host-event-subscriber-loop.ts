import type {
  SessionHostEventCursor,
  SessionHostEventEnvelope,
  SessionHostEventResyncReason,
} from '@shared/types/session-host-event'
import * as Effect from 'effect/Effect'
import { sessionWaitResyncBackoffMs } from '../application/session-host-condition-wait'
import type {
  SessionHostEventHub,
  SessionHostEventSubscription,
} from '../application/session-host-event-hub'

/** Overlap window for canonical resync queries so boundary writes are never missed. */
export const HOST_SUBSCRIBER_RESYNC_LOOKBACK_MS = 5_000

/** Earliest timestamp a canonical resync must inspect after missing Host events. */
export function hostSubscriberResyncSince(hostStartedAt: number, lastProcessedAt: number) {
  return Math.max(hostStartedAt, lastProcessedAt - HOST_SUBSCRIBER_RESYNC_LOOKBACK_MS)
}

export type HostEventSubscriberRecovery<Counts> =
  | {
      readonly recoveredVia: 'cursor-replay'
      readonly reason: SessionHostEventResyncReason
      readonly consecutiveResyncs: number
    }
  | {
      readonly recoveredVia: 'canonical-resync'
      readonly reason: SessionHostEventResyncReason
      readonly consecutiveResyncs: number
      readonly counts: Counts
    }

export interface HostEventSubscriberInput<Counts, R = never> {
  readonly eventHub: SessionHostEventHub
  readonly accepts: (event: SessionHostEventEnvelope) => boolean
  readonly hostStartedAt: number
  readonly onEvent: (event: SessionHostEventEnvelope) => Effect.Effect<void, never, R>
  readonly onCanonicalResync: (context: {
    readonly since: number
    readonly reason: SessionHostEventResyncReason
    readonly consecutiveResyncs: number
  }) => Effect.Effect<Counts, never, R>
  readonly onRecovered: (recovery: HostEventSubscriberRecovery<Counts>) => void
  readonly now?: () => number
}

/**
 * Forks a scoped background subscriber on the Session Host event hub.
 *
 * Events are filtered before buffering via `accepts`. On `resync-required`, the loop first tries
 * cursor replay from the last delivered event (zero missed events while still in the hub's replay
 * window). If replay fails, it backs off (`0, 50, 100, 200, 400, 800, 1000 ms` across consecutive
 * resyncs with no delivered event), subscribes at the current cursor FIRST so events arriving
 * during SQLite reads buffer on the new subscription, and then reloads canonical state. A failed
 * subscribe never throws out of the background fiber; it retries after backoff.
 */
export function forkHostEventSubscriber<Counts, R = never>(
  input: HostEventSubscriberInput<Counts, R>,
) {
  return Effect.gen(function* () {
    const now = input.now ?? Date.now
    let lastCursor: SessionHostEventCursor = input.eventHub.cursor()
    let lastProcessedAt = input.hostStartedAt
    const initial = input.eventHub.subscribeAfter(lastCursor, input.accepts)
    let subscription: SessionHostEventSubscription | undefined =
      initial.status === 'ready' ? initial.subscription : undefined
    let consecutiveResyncs = subscription ? 0 : 1
    let pendingReason: SessionHostEventResyncReason =
      initial.status === 'ready' ? 'slow-consumer' : initial.reason

    yield* Effect.addFinalizer(() => Effect.sync(() => subscription?.close()))

    yield* Effect.forkScoped(
      Effect.gen(function* () {
        while (true) {
          if (!subscription) {
            const backoffMs = sessionWaitResyncBackoffMs(consecutiveResyncs)
            if (backoffMs > 0) yield* Effect.sleep(backoffMs)

            const replay = input.eventHub.subscribeAfter(lastCursor, input.accepts)
            if (replay.status === 'ready') {
              subscription = replay.subscription
              input.onRecovered({
                recoveredVia: 'cursor-replay',
                reason: pendingReason,
                consecutiveResyncs,
              })
              continue
            }

            const tailCursor = input.eventHub.cursor()
            const tail = input.eventHub.subscribeAfter(tailCursor, input.accepts)
            if (tail.status !== 'ready') {
              pendingReason = tail.reason
              consecutiveResyncs += 1
              continue
            }

            subscription = tail.subscription
            lastCursor = tailCursor
            const resyncStartedAt = now()
            const counts = yield* input.onCanonicalResync({
              since: hostSubscriberResyncSince(input.hostStartedAt, lastProcessedAt),
              reason: pendingReason,
              consecutiveResyncs,
            })
            if (resyncStartedAt > lastProcessedAt) lastProcessedAt = resyncStartedAt
            input.onRecovered({
              recoveredVia: 'canonical-resync',
              reason: pendingReason,
              consecutiveResyncs,
              counts,
            })
            continue
          }

          const activeSubscription = subscription
          const delivery = yield* Effect.promise(() => activeSubscription.next())
          if (delivery.status === 'closed') return
          if (delivery.status === 'cursor-advanced') {
            lastCursor = delivery.cursor
            continue
          }
          if (delivery.status === 'resync-required') {
            activeSubscription.close()
            if (subscription === activeSubscription) subscription = undefined
            pendingReason = delivery.reason
            consecutiveResyncs += 1
            continue
          }
          consecutiveResyncs = 0
          lastCursor = delivery.event.cursor
          if (delivery.event.timestamp > lastProcessedAt) {
            lastProcessedAt = delivery.event.timestamp
          }
          yield* input.onEvent(delivery.event)
        }
      }),
    )
  })
}

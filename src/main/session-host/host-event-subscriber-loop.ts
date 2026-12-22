import type {
  SessionHostEventCursor,
  SessionHostEventEnvelope,
  SessionHostEventResyncReason,
} from '@shared/types/session-host-event'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { sessionWaitResyncBackoffMs } from '../application/session-host-condition-wait'
import type {
  SessionHostEventHub,
  SessionHostEventSubscription,
} from '../application/session-host-event-hub'
import { createLogger } from '../logger'

const logger = createLogger('host-event-subscriber')
const SUBSCRIBE_OPTIONS = { advanceFilteredCursor: true } as const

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
  }) => Effect.Effect<Counts, Error, R>
  readonly onRecovered: (recovery: HostEventSubscriberRecovery<Counts>) => void
  readonly now?: () => number
}

interface SubscriberLoopState {
  lastCursor: SessionHostEventCursor
  lastProcessedAt: number
  subscription: SessionHostEventSubscription | undefined
  consecutiveResyncs: number
  pendingReason: SessionHostEventResyncReason
}

function runCanonicalResyncWithRetry<Counts, R>(
  input: HostEventSubscriberInput<Counts, R>,
  subscription: SessionHostEventSubscription,
  state: SubscriberLoopState,
  now: () => number,
) {
  return Effect.gen(function* () {
    while (true) {
      const terminal = subscription.terminalState()
      if (terminal?.status === 'closed') return 'closed' as const
      if (terminal?.status === 'resync-required') {
        subscription.close()
        if (state.subscription === subscription) state.subscription = undefined
        state.pendingReason = terminal.reason
        state.consecutiveResyncs += 1
        return 'dropped' as const
      }

      const resyncStartedAt = now()
      const exit = yield* Effect.exit(
        input.onCanonicalResync({
          since: hostSubscriberResyncSince(input.hostStartedAt, state.lastProcessedAt),
          reason: state.pendingReason,
          consecutiveResyncs: state.consecutiveResyncs,
        }),
      )
      if (Exit.isSuccess(exit)) {
        const recoveredResyncs = state.consecutiveResyncs
        if (resyncStartedAt > state.lastProcessedAt) state.lastProcessedAt = resyncStartedAt
        if (subscription.terminalState() === null) state.consecutiveResyncs = 0
        input.onRecovered({
          recoveredVia: 'canonical-resync',
          reason: state.pendingReason,
          consecutiveResyncs: recoveredResyncs,
          counts: exit.value,
        })
        return 'recovered' as const
      }
      if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.failCause(exit.cause)

      logger.warn('Host event subscriber canonical resync failed; retrying after backoff', {
        reason: state.pendingReason,
        consecutiveResyncs: state.consecutiveResyncs,
        cause: Cause.pretty(exit.cause),
      })
      state.consecutiveResyncs += 1
      const retryBackoffMs = sessionWaitResyncBackoffMs(state.consecutiveResyncs)
      if (retryBackoffMs > 0) yield* Effect.sleep(retryBackoffMs)
    }
  })
}

function recoverSubscription<Counts, R>(
  input: HostEventSubscriberInput<Counts, R>,
  state: SubscriberLoopState,
  now: () => number,
) {
  return Effect.gen(function* () {
    const backoffMs = sessionWaitResyncBackoffMs(state.consecutiveResyncs)
    if (backoffMs > 0) yield* Effect.sleep(backoffMs)

    const replay = input.eventHub.subscribeAfter(state.lastCursor, input.accepts, SUBSCRIBE_OPTIONS)
    if (replay.status === 'ready') {
      state.subscription = replay.subscription
      const recoveredResyncs = state.consecutiveResyncs
      if (replay.subscription.terminalState() === null) state.consecutiveResyncs = 0
      input.onRecovered({
        recoveredVia: 'cursor-replay',
        reason: state.pendingReason,
        consecutiveResyncs: recoveredResyncs,
      })
      return 'continue' as const
    }

    const tailCursor = input.eventHub.cursor()
    const tail = input.eventHub.subscribeAfter(tailCursor, input.accepts, SUBSCRIBE_OPTIONS)
    if (tail.status !== 'ready') {
      state.pendingReason = tail.reason
      state.consecutiveResyncs += 1
      return 'continue' as const
    }

    state.subscription = tail.subscription
    state.lastCursor = tailCursor
    const outcome = yield* runCanonicalResyncWithRetry(input, tail.subscription, state, now)
    return outcome === 'closed' ? ('stop' as const) : ('continue' as const)
  })
}

/**
 * Forks a scoped background subscriber on the Session Host event hub.
 *
 * Events are filtered before buffering via `accepts`, with `advanceFilteredCursor: true` so
 * `lastCursor` advances past filtered-out traffic. On `resync-required`, the loop first tries
 * cursor replay from the last delivered cursor (zero missed events while still in the hub's replay
 * window). If replay fails, it backs off (`0, 50, 100, 200, 400, 800, 1000 ms` across consecutive
 * resyncs), subscribes at the current cursor FIRST so events arriving during SQLite reads buffer
 * on the new subscription, and then reloads canonical state. A failed subscribe or canonical
 * resync never throws out of the background fiber; it keeps `lastProcessedAt` unchanged and
 * retries after backoff while keeping the live subscription open (or re-entering recovery if the
 * subscription dropped meanwhile).
 */
export function forkHostEventSubscriber<Counts, R = never>(
  input: HostEventSubscriberInput<Counts, R>,
) {
  return Effect.gen(function* () {
    const now = input.now ?? Date.now
    const initialCursor = input.eventHub.cursor()
    const initial = input.eventHub.subscribeAfter(initialCursor, input.accepts, SUBSCRIBE_OPTIONS)
    const state: SubscriberLoopState = {
      lastCursor: initialCursor,
      lastProcessedAt: input.hostStartedAt,
      subscription: initial.status === 'ready' ? initial.subscription : undefined,
      consecutiveResyncs: initial.status === 'ready' ? 0 : 1,
      pendingReason: initial.status === 'ready' ? 'slow-consumer' : initial.reason,
    }

    yield* Effect.addFinalizer(() => Effect.sync(() => state.subscription?.close()))

    yield* Effect.forkScoped(
      Effect.gen(function* () {
        while (true) {
          if (!state.subscription) {
            const action = yield* recoverSubscription(input, state, now)
            if (action === 'stop') return
            continue
          }

          const activeSubscription = state.subscription
          const delivery = yield* Effect.promise(() => activeSubscription.next())
          if (delivery.status === 'closed') return
          if (delivery.status === 'cursor-advanced') {
            state.lastCursor = delivery.cursor
            continue
          }
          if (delivery.status === 'resync-required') {
            activeSubscription.close()
            if (state.subscription === activeSubscription) state.subscription = undefined
            state.pendingReason = delivery.reason
            state.consecutiveResyncs += 1
            continue
          }
          state.consecutiveResyncs = 0
          state.lastCursor = delivery.event.cursor
          if (delivery.event.timestamp > state.lastProcessedAt) {
            state.lastProcessedAt = delivery.event.timestamp
          }
          yield* input.onEvent(delivery.event)
        }
      }),
    )
  })
}

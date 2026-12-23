import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import {
  forkHostEventSubscriber,
  type HostEventSubscriberRecovery,
} from '../host-event-subscriber-loop'

const flushMicrotasks = Effect.promise(
  () => new Promise<void>((resolve) => queueMicrotask(resolve)),
).pipe(Effect.andThen(Effect.yieldNow))

describe('forkHostEventSubscriber (#692)', () => {
  it('advances lastCursor past filtered-out delta floods so cursor replay still succeeds', async () => {
    const eventHub = new SessionHostEventHub({
      subscriberCapacity: 4,
      subscriberByteCapacity: 4_096,
      subscriberAggregateByteCapacity: 2_048,
      replayCapacity: 8,
    })

    const received: string[] = []
    const recoveries: HostEventSubscriberRecovery<{ readonly ok: number }>[] = []
    let canonicalCalls = 0
    let releaseBlocker!: () => void
    const blockerPromise = new Promise<void>((resolve) => {
      releaseBlocker = resolve
    })

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* forkHostEventSubscriber({
            eventHub,
            accepts: (event) => event.payload.kind === 'session-state-changed',
            hostStartedAt: 1_000,
            onEvent: (event) =>
              Effect.promise(async () => {
                if ('sessionId' in event.payload && event.payload.sessionId === 'blocker') {
                  await blockerPromise
                }
                if ('sessionId' in event.payload) received.push(event.payload.sessionId)
              }),
            onCanonicalResync: () =>
              Effect.sync(() => {
                canonicalCalls += 1
                return { ok: 1 }
              }),
            onRecovered: (recovery) => recoveries.push(recovery),
            now: () => 2_000,
          })

          // Publish more filtered-out deltas than replayCapacity so an unadvanced cursor expires.
          for (let i = 0; i < 20; i += 1) {
            eventHub.publish(
              fromPartial<SessionHostEventPayload>({
                kind: 'session-transport',
                sessionId: 'noise',
                event: {
                  type: 'message_update',
                  assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: `d-${i}` },
                },
              }),
            )
          }
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)))

          const peer = eventHub.subscribeAfter(eventHub.cursor(), () => true)
          expect(peer.status).toBe('ready')
          if (peer.status !== 'ready') return
          eventHub.publish(
            fromPartial<SessionHostEventPayload>({
              kind: 'session-transport',
              sessionId: 'noise',
              event: { type: 'tool_execution_end', result: 'x'.repeat(1_700) },
            }),
          )

          eventHub.publish({
            kind: 'session-state-changed',
            sessionId: 'blocker',
            stateRevision: 1,
            operation: 'run-settled',
          })
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)))
          eventHub.publish({
            kind: 'session-state-changed',
            sessionId: 'after-flood',
            stateRevision: 2,
            operation: 'run-settled',
          })
          peer.subscription.close()
          releaseBlocker()

          yield* Effect.promise(async () => {
            for (let i = 0; i < 50 && !received.includes('after-flood'); i += 1) {
              await new Promise((resolve) => setTimeout(resolve, 5))
            }
          })
        }),
      ),
    )

    expect(received).toEqual(['blocker', 'after-flood'])
    expect(canonicalCalls).toBe(0)
    expect(recoveries).toEqual([
      { recoveredVia: 'cursor-replay', reason: 'slow-consumer', consecutiveResyncs: 1 },
    ])
    eventHub.close()
  })

  it('retries failed canonical resync after backoff without advancing lastProcessedAt, keeps live events, and resets backoff on success', async () => {
    const eventHub = new SessionHostEventHub({ subscriberCapacity: 2, replayCapacity: 2 })
    const received: string[] = []
    const recoveries: HostEventSubscriberRecovery<{ readonly attempt: number }>[] = []
    const sinces: number[] = []
    let currentTime = 10_000
    let attempts = 0

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* forkHostEventSubscriber({
            eventHub,
            accepts: () => true,
            hostStartedAt: 1_000,
            onEvent: (event) =>
              Effect.sync(() => {
                if ('sessionId' in event.payload) received.push(event.payload.sessionId)
              }),
            onCanonicalResync: ({ since }) => {
              attempts += 1
              sinces.push(since)
              if (attempts === 1) return Effect.fail(new Error('transient sqlite error'))
              return Effect.succeed({ attempt: attempts })
            },
            onRecovered: (recovery) => recoveries.push(recovery),
            now: () => currentTime,
          })

          // Force overflow so canonical resync runs.
          for (let i = 0; i < 5; i += 1) {
            eventHub.publish({
              kind: 'session-state-changed',
              sessionId: `overflow-${i}`,
              stateRevision: i + 1,
              operation: 'run-settled',
            })
          }
          yield* flushMicrotasks
          yield* flushMicrotasks
          expect(attempts).toBe(1)
          expect(recoveries).toEqual([])

          // Event arriving while backing off from the failed resync buffers on the live subscription.
          currentTime = 25_000
          eventHub.publish({
            kind: 'session-state-changed',
            sessionId: 'buffered-during-retry',
            stateRevision: 9,
            operation: 'run-settled',
          })

          yield* TestClock.adjust('50 millis')
          yield* flushMicrotasks
          yield* flushMicrotasks

          expect(attempts).toBe(2)
          // lastProcessedAt was NOT advanced on the failed attempt, so both attempts share `since`.
          expect(sinces[0]).toBe(sinces[1])
          expect(recoveries).toEqual([
            {
              recoveredVia: 'canonical-resync',
              reason: 'slow-consumer',
              consecutiveResyncs: 2,
              counts: { attempt: 2 },
            },
          ])
          expect(received).toContain('buffered-during-retry')

          // Next overflow with no event between starts fresh at consecutiveResyncs: 1.
          for (let i = 0; i < 5; i += 1) {
            eventHub.publish({
              kind: 'session-state-changed',
              sessionId: `overflow-again-${i}`,
              stateRevision: i + 20,
              operation: 'run-settled',
            })
          }
          yield* flushMicrotasks
          yield* flushMicrotasks
          expect(recoveries.at(-1)).toEqual({
            recoveredVia: 'canonical-resync',
            reason: 'slow-consumer',
            consecutiveResyncs: 1,
            counts: { attempt: 3 },
          })
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    )

    eventHub.close()
  })

  it('re-enters recovery when the live subscription drops during canonical resync retry backoff', async () => {
    const eventHub = new SessionHostEventHub({ subscriberCapacity: 2, replayCapacity: 2 })
    const recoveries: HostEventSubscriberRecovery<{ readonly attempt: number }>[] = []
    let attempts = 0

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* forkHostEventSubscriber({
            eventHub,
            accepts: () => true,
            hostStartedAt: 1_000,
            onEvent: () => Effect.void,
            onCanonicalResync: () => {
              attempts += 1
              if (attempts === 1) return Effect.fail(new Error('sqlite busy'))
              return Effect.succeed({ attempt: attempts })
            },
            onRecovered: (recovery) => recoveries.push(recovery),
            now: () => 2_000,
          })

          for (let i = 0; i < 5; i += 1) {
            eventHub.publish({
              kind: 'session-state-changed',
              sessionId: `drop-1-${i}`,
              stateRevision: i + 1,
              operation: 'run-settled',
            })
          }
          yield* flushMicrotasks
          yield* flushMicrotasks
          expect(attempts).toBe(1)

          // Overflow the live subscription while sleeping before retry.
          for (let i = 0; i < 5; i += 1) {
            eventHub.publish({
              kind: 'session-state-changed',
              sessionId: `drop-2-${i}`,
              stateRevision: i + 10,
              operation: 'run-settled',
            })
          }

          // First sleep finishes (50 ms), sees dropped subscription, re-enters recovery and sleeps (100 ms).
          yield* TestClock.adjust('50 millis')
          yield* flushMicrotasks
          yield* flushMicrotasks
          expect(recoveries).toEqual([])
          yield* TestClock.adjust('100 millis')
          yield* flushMicrotasks
          yield* flushMicrotasks

          expect(attempts).toBe(2)
          expect(recoveries).toEqual([
            {
              recoveredVia: 'canonical-resync',
              reason: 'slow-consumer',
              consecutiveResyncs: 3,
              counts: { attempt: 2 },
            },
          ])
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    )

    eventHub.close()
  })
})

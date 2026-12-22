import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listOutstandingDesktopNotifications } from '../../application/desktop-notifications/desktop-notification-registry'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { DesktopNotificationFacts } from '../../ports/desktop-notification-facts'
import { DesktopNotificationHostPresenter } from '../../ports/desktop-notification-host-presenter'
import { HiveAncestry } from '../../ports/hive-ancestry'
import { SettingsService } from '../../services/settings-service'
import { runDesktopNotificationsBackground } from '../desktop-notification-background'
import { runHiveAncestorRefreshBackground } from '../hive-ancestor-refresh-background'
import {
  forkHostEventSubscriber,
  type HostEventSubscriberRecovery,
} from '../host-event-subscriber-loop'
import { publishSessionHostEvent } from '../session-host-events'
import {
  createResyncTestContext,
  type Deferred,
  deferred,
  makeNotificationFacts,
  makeSettingsService,
  publishRunSettled,
} from './host-event-subscriber-resync.test-support'

const ctx = createResyncTestContext()

afterEach(async () => {
  await ctx.cleanupAll()
})

describe('Host event subscriber filtering, Hive ancestor resync, and backoff (#692)', () => {
  it('ignores streaming delta floods and multi-KB tool_execution_end events without dropping either subscriber', async () => {
    const { eventHub, published } = ctx.setupEventRuntime({
      subscriberCapacity: 4,
      subscriberByteCapacity: 4_096,
      replayCapacity: 8,
    })

    let settledRunsCalls = 0
    let activitySinceCalls = 0
    const facts = makeNotificationFacts({
      settledRunsSince: () =>
        Effect.sync(() => {
          settledRunsCalls += 1
          return []
        }),
    })

    await ctx.startScoped(
      Effect.all([runDesktopNotificationsBackground, runHiveAncestorRefreshBackground]).pipe(
        Effect.provideService(DesktopNotificationFacts, facts),
        Effect.provideService(DesktopNotificationHostPresenter, {
          show: () => {},
          withdraw: () => {},
        }),
        Effect.provideService(SettingsService, makeSettingsService()),
        Effect.provideService(HiveAncestry, {
          ancestorsOf: (id) => Effect.succeed(id === 'worker-1' ? ['queen-1'] : []),
          ancestorsWithWorkerActivitySince: () =>
            Effect.sync(() => {
              activitySinceCalls += 1
              return []
            }),
        }),
        Effect.asVoid,
      ),
    )

    expect(eventHub.subscriberCount()).toBe(2)

    for (let i = 0; i < 50; i += 1) {
      publishSessionHostEvent(
        fromPartial<SessionHostEventPayload>({
          kind: 'session-transport',
          sessionId: 'worker-1',
          event: {
            type: 'message_update',
            assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: `chunk-${i}` },
          },
        }),
      )
    }
    publishSessionHostEvent(
      fromPartial<SessionHostEventPayload>({
        kind: 'session-transport',
        sessionId: 'worker-1',
        event: {
          type: 'tool_execution_end',
          toolCallId: 'tc-1',
          toolName: 'bash',
          result: 'x'.repeat(10_000),
          isError: false,
        },
      }),
    )

    publishRunSettled('worker-1', 'run-worker-1', 2)
    publishRunSettled('root-1', 'run-root-1', 2)

    await vi.waitFor(() => {
      expect(published).toContainEqual({
        kind: 'session-list-changed',
        sessionId: 'queen-1',
        change: 'updated',
        catalogOnly: true,
      })
      expect(listOutstandingDesktopNotifications().map((n) => n.target)).toContainEqual({
        kind: 'session',
        sessionId: 'root-1',
      })
    })
    expect(eventHub.subscriberCount()).toBe(2)
    expect(settledRunsCalls).toBe(0)
    expect(activitySinceCalls).toBe(0)
  })

  it('recovers hive-ancestor-refresh-background via cursor replay when still in window', async () => {
    const { eventHub, published } = ctx.setupEventRuntime({
      subscriberCapacity: 8,
      subscriberByteCapacity: 4_096,
      subscriberAggregateByteCapacity: 2_048,
      replayCapacity: 64,
    })
    let blockAncestors: Deferred | null = null
    let canonicalCalls = 0

    await ctx.startScoped(
      runHiveAncestorRefreshBackground.pipe(
        Effect.provideService(HiveAncestry, {
          ancestorsOf: (id) =>
            Effect.promise(async () => {
              if (id === 'blocker-worker' && blockAncestors) await blockAncestors.promise
              return id === 'replayed-worker' ? ['queen-replay'] : []
            }),
          ancestorsWithWorkerActivitySince: () =>
            Effect.sync(() => {
              canonicalCalls += 1
              return []
            }),
        }),
      ),
    )

    const peer = eventHub.subscribeAfter(eventHub.cursor(), () => true)
    expect(peer.status).toBe('ready')
    if (peer.status !== 'ready') return
    publishSessionHostEvent(
      fromPartial<SessionHostEventPayload>({
        kind: 'session-transport',
        sessionId: 'noise',
        event: { type: 'tool_execution_end', result: 'z'.repeat(1_700) },
      }),
    )

    blockAncestors = deferred()
    publishRunSettled('blocker-worker', 'run-blocker', 1)
    await new Promise((resolve) => setTimeout(resolve, 10))
    publishRunSettled('replayed-worker', 'run-replayed', 2)
    peer.subscription.close()
    blockAncestors.resolve()

    await vi.waitFor(() => {
      expect(published).toContainEqual({
        kind: 'session-list-changed',
        sessionId: 'queen-replay',
        change: 'updated',
        catalogOnly: true,
      })
    })
    expect(canonicalCalls).toBe(0)
  })

  it('republishes deduplicated affected ancestors on expired cursor without touching historical parents', async () => {
    const { published } = ctx.setupEventRuntime({ subscriberCapacity: 2, replayCapacity: 2 })
    let blockExpired: Deferred | null = null
    const canonicalSinces: number[] = []

    await ctx.startScoped(
      runHiveAncestorRefreshBackground.pipe(
        Effect.provideService(HiveAncestry, {
          ancestorsOf: (id) =>
            Effect.promise(async () => {
              if (id === 'blocker-worker' && blockExpired) await blockExpired.promise
              return id === 'after-worker' ? ['queen-after'] : []
            }),
          ancestorsWithWorkerActivitySince: (since) =>
            Effect.sync(() => {
              canonicalSinces.push(since)
              return ['planner-1', 'queen-1']
            }),
        }),
      ),
    )

    blockExpired = deferred()
    publishRunSettled('blocker-worker', 'run-blocker', 1)
    await new Promise((resolve) => setTimeout(resolve, 10))
    for (let i = 0; i < 6; i += 1) {
      publishRunSettled(`burst-${i}`, `run-burst-${i}`, i + 1)
    }
    blockExpired.resolve()

    await vi.waitFor(() => {
      expect(canonicalSinces).toHaveLength(1)
      expect(published).toContainEqual({
        kind: 'session-list-changed',
        sessionId: 'planner-1',
        change: 'updated',
        catalogOnly: true,
      })
      expect(published).toContainEqual({
        kind: 'session-list-changed',
        sessionId: 'queen-1',
        change: 'updated',
        catalogOnly: true,
      })
    })
    expect(
      published.filter(
        (event) =>
          event.kind === 'session-list-changed' &&
          event.catalogOnly === true &&
          event.sessionId === 'historical-queen',
      ),
    ).toEqual([])

    publishRunSettled('after-worker', 'run-after', 3)
    await vi.waitFor(() => {
      expect(published).toContainEqual({
        kind: 'session-list-changed',
        sessionId: 'queen-after',
        change: 'updated',
        catalogOnly: true,
      })
    })
  })

  it('backs off on repeated subscribe failures without killing the fiber and resets on first event', async () => {
    const eventHub = new SessionHostEventHub({ subscriberCapacity: 4, replayCapacity: 4 })
    const originalSubscribe = eventHub.subscribeAfter.bind(eventHub)
    let remainingFailures = 4
    vi.spyOn(eventHub, 'subscribeAfter').mockImplementation((cursor, accepts, options) => {
      if (remainingFailures > 0) {
        remainingFailures -= 1
        return { status: 'resync-required', reason: 'slow-consumer', cursor: eventHub.cursor() }
      }
      return originalSubscribe(cursor, accepts, options)
    })

    const received: string[] = []
    const recoveries: HostEventSubscriberRecovery<{ readonly ok: number }>[] = []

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
            onCanonicalResync: () => Effect.succeed({ ok: 1 }),
            onRecovered: (recovery) => recoveries.push(recovery),
            now: () => 2_000,
          })

          yield* Effect.yieldNow
          expect(recoveries).toEqual([])
          yield* TestClock.adjust('50 millis')
          yield* Effect.yieldNow

          expect(recoveries).toEqual([
            {
              recoveredVia: 'canonical-resync',
              reason: 'slow-consumer',
              consecutiveResyncs: 2,
              counts: { ok: 1 },
            },
          ])

          eventHub.publish({
            kind: 'session-state-changed',
            sessionId: 'alive-after-backoff',
            stateRevision: 1,
            operation: 'run-settled',
          })
          yield* Effect.yieldNow
          expect(received).toEqual(['alive-after-backoff'])

          remainingFailures = 1
          for (let i = 0; i < 6; i += 1) {
            eventHub.publish({
              kind: 'session-state-changed',
              sessionId: `overflow-${i}`,
              stateRevision: i + 2,
              operation: 'run-settled',
            })
          }
          yield* Effect.yieldNow
          expect(recoveries.at(-1)).toEqual({
            recoveredVia: 'canonical-resync',
            reason: 'slow-consumer',
            consecutiveResyncs: 1,
            counts: { ok: 1 },
          })
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    )

    eventHub.close()
  })
})

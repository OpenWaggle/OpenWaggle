import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeAttributedEventLoopSlicer,
  makeEventLoopSlicer,
  yieldToEventLoop,
} from '../event-loop-slice'
import { hostSyncStallTracker } from '../sync-stall-attribution'

afterEach(() => {
  vi.useRealTimers()
})

describe('event loop slices', () => {
  it('lets pending I/O callbacks run once a slice used its budget', async () => {
    let clock = 0
    const slice = makeEventLoopSlicer(5, () => clock)
    const order: string[] = []
    const work = Effect.gen(function* () {
      setImmediate(() => order.push('io'))
      // Synchronous work, like SQLite statements, that has not used the budget yet.
      clock = 4
      yield* slice
      order.push('before budget')
      clock = 9
      yield* slice
      order.push('after budget')
    })

    await Effect.runPromise(work)

    expect(order).toEqual(['before budget', 'io', 'after budget'])
  })

  it('still yields while a test fakes the timers', async () => {
    vi.useFakeTimers()
    let ran = false
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* yieldToEventLoop
        ran = true
      }),
    )
    expect(ran).toBe(true)
  })

  it('keeps activePhases clear across yields and omits activePhases when trackActive is false', async () => {
    hostSyncStallTracker.clear()
    let clock = 0
    const activeSlicer = makeAttributedEventLoopSlicer('session:hydrate-detail', {
      budgetMs: 20,
      now: () => clock,
    })
    let activeDuringYield: readonly string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        expect(hostSyncStallTracker.activePhases()).toContain('session:hydrate-detail')
        activeSlicer.tick(5)
        clock = 60
        setImmediate(() => {
          activeDuringYield = hostSyncStallTracker.activePhases()
        })
        yield* activeSlicer.yieldIfDue
        expect(hostSyncStallTracker.activePhases()).toContain('session:hydrate-detail')
        activeSlicer.finish()
      }),
    )
    expect(activeDuringYield).not.toContain('session:hydrate-detail')
    expect(hostSyncStallTracker.activePhases()).not.toContain('session:hydrate-detail')

    hostSyncStallTracker.clear()
    clock = 0
    const passiveSlicer = makeAttributedEventLoopSlicer('snapshot:reconcile', {
      budgetMs: 20,
      now: () => clock,
      trackActive: false,
    })
    expect(hostSyncStallTracker.activePhases()).not.toContain('snapshot:reconcile')
    passiveSlicer.tick(3)
    clock = 80
    passiveSlicer.finish()
    expect(hostSyncStallTracker.drain()).toEqual([
      { phase: 'snapshot:reconcile', durationMs: 80, count: 3 },
    ])
  })
})

import * as Effect from 'effect/Effect'
import { nextMacrotask } from '../adapters/platform/event-loop'
import { startSyncSpan } from './sync-stall-attribution'

/**
 * The longest synchronous stretch a bulk Host write runs before it lets the event loop run.
 * better-sqlite3 runs every statement on the main thread, and Effect resumes fibers through
 * microtasks, so a long chain of statements never gave sockets or timers a turn (#357).
 */
export const EVENT_LOOP_SLICE_BUDGET_MS = 20

/**
 * Returns to the event loop, so pending I/O and timers run. It schedules through the platform
 * adapter's `nextMacrotask`, which holds the runtime's own `setImmediate`, not the global test fake
 * timers replace. Inside a SQL transaction this is safe: other fibers' statements wait for the
 * connection until the transaction ends.
 */
export const yieldToEventLoop = Effect.callback<void>((resume) => {
  const cancel = nextMacrotask(() => resume(Effect.void))
  return Effect.sync(cancel)
})

/** A yield point that only yields once the current slice ran for `budgetMs` or longer. */
export function makeEventLoopSlicer(
  budgetMs = EVENT_LOOP_SLICE_BUDGET_MS,
  now: () => number = () => performance.now(),
) {
  let sliceStartedAt = now()
  return Effect.suspend(() => {
    if (now() - sliceStartedAt < budgetMs) return Effect.void
    return Effect.tap(yieldToEventLoop, () =>
      Effect.sync(() => {
        sliceStartedAt = now()
      }),
    )
  })
}

/**
 * An event-loop slicer paired with synchronous stall attribution: each uninterrupted slice between
 * yields is timed under `phase`, recording spans >= 50 ms without splitting active stretches.
 */
export function makeAttributedEventLoopSlicer(
  phase: string,
  budgetMs = EVENT_LOOP_SLICE_BUDGET_MS,
  now: () => number = () => performance.now(),
) {
  let sliceStartedAt = now()
  let endSpan = startSyncSpan(phase)
  let count = 0
  return {
    tick(items = 1) {
      count += items
    },
    yieldIfDue: Effect.suspend(() => {
      if (now() - sliceStartedAt < budgetMs) return Effect.void
      endSpan({ count })
      count = 0
      return Effect.tap(yieldToEventLoop, () =>
        Effect.sync(() => {
          sliceStartedAt = now()
          endSpan = startSyncSpan(phase)
        }),
      )
    }),
    finish() {
      endSpan({ count })
      count = 0
    },
  }
}

/**
 * The same yield point for Promise code: returns a promise to await once the slice ran for
 * `budgetMs`, and `undefined` otherwise, so a tight loop does not await on every step.
 */
export function makeAsyncEventLoopSlicer(
  budgetMs = EVENT_LOOP_SLICE_BUDGET_MS,
  now: () => number = () => performance.now(),
) {
  let sliceStartedAt = now()
  return () => {
    if (now() - sliceStartedAt < budgetMs) return undefined
    return new Promise<void>((resolve) => {
      nextMacrotask(() => {
        sliceStartedAt = now()
        resolve()
      })
    })
  }
}

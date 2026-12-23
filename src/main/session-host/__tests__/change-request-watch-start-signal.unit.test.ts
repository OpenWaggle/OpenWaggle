import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createChangeRequestWatchStartSignal } from '../change-request-watch-start-signal'

const TICK_SLEEP_MS = 40

/** One wait of the watch loop: a start, or the sleep until the next tick. */
function nextWait(signal: ReturnType<typeof createChangeRequestWatchStartSignal>) {
  return Effect.runPromise(
    Effect.raceFirst(
      signal.wait.pipe(Effect.as('start' as const)),
      Effect.sleep(TICK_SLEEP_MS).pipe(Effect.as('sleep' as const)),
    ),
  )
}

describe('the change request watch start signal', () => {
  it('ends the wait when a watch starts, and sleeps when none does', async () => {
    const signal = createChangeRequestWatchStartSignal()

    const waiting = nextWait(signal)
    signal.notify()

    await expect(waiting).resolves.toBe('start')
    await expect(nextWait(signal)).resolves.toBe('sleep')
  })

  // Regression: the wait a start ended stayed registered, and swallowed the next start.
  it('remembers a start that arrives during the tick a start began', async () => {
    const signal = createChangeRequestWatchStartSignal()
    const waiting = nextWait(signal)
    signal.notify()
    await waiting

    signal.notify()

    await expect(nextWait(signal)).resolves.toBe('start')
    await expect(nextWait(signal)).resolves.toBe('sleep')
  })

  it('remembers a start that arrives during the tick a sleep began', async () => {
    const signal = createChangeRequestWatchStartSignal()
    await expect(nextWait(signal)).resolves.toBe('sleep')

    signal.notify()
    signal.notify()

    await expect(nextWait(signal)).resolves.toBe('start')
    await expect(nextWait(signal)).resolves.toBe('sleep')
  })
})

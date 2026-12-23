import * as Effect from 'effect/Effect'

/**
 * Tells the watch loop that a watch started, so its first read does not wait for the next tick.
 * A start that arrives while nothing waits (a tick is running) is remembered, and the next wait
 * ends at once. One start ends one wait.
 */
export function createChangeRequestWatchStartSignal() {
  let started = false
  let waiting: (() => void) | null = null
  const notify = () => {
    started = true
    // A wait that already ended is not left behind: a callback's cleanup runs only on interrupt.
    const go = waiting
    waiting = null
    go?.()
  }
  const wait = Effect.callback<void>((resume) => {
    const go = () => {
      started = false
      resume(Effect.void)
    }
    if (started) go()
    else waiting = go
    return Effect.sync(() => {
      if (waiting === go) waiting = null
    })
  })
  return { notify, wait }
}

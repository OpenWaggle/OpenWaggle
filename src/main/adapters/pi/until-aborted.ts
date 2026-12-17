import * as Effect from 'effect/Effect'

/** Completes when `signal` aborts: a stream interrupted with it ends then. */
export function untilAborted(signal: AbortSignal) {
  return Effect.callback<void>((resume) => {
    const onAbort = () => resume(Effect.void)
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', onAbort))
  })
}

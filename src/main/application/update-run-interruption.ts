import * as Effect from 'effect/Effect'

/**
 * How the Session Host stops every active Run for an update the person chose to install now
 * (Restart now, #667). The Host's bootstrap registers it, because stopping a Run dispatches a
 * Session Control command and the Host UI dispatcher that answers the window's request cannot
 * import the command dispatcher that imports it.
 */
let interruptRunsForUpdate: (() => Promise<void>) | undefined

export function registerUpdateRunInterruption(interrupt: () => Promise<void>) {
  interruptRunsForUpdate = interrupt
}

export function interruptSessionRunsForUpdate() {
  const interrupt = interruptRunsForUpdate
  if (!interrupt) {
    return Effect.fail(new Error('This Session Host cannot stop Runs for an update yet.'))
  }
  return Effect.tryPromise({
    try: interrupt,
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}

/**
 * The quit signals a Node Host gets (SIGTERM, SIGINT), handed to the Host's quit handlers
 * (`SessionHostProcessShell.onQuitSignal`). The Host registers its handler only once it listens,
 * so a signal that comes while it starts is remembered and runs the first handler registered:
 * a Host asked to stop while it starts stops once it can, instead of serving on.
 */
export function createSessionHostQuitSignals() {
  const handlers = new Set<() => void>()
  let quitRequested = false
  return {
    onQuitSignal: (onQuit: () => void) => {
      handlers.add(onQuit)
      if (quitRequested) onQuit()
      return () => void handlers.delete(onQuit)
    },
    /** A quit signal came: each handler runs now, and one registered later runs as it registers. */
    quit: () => {
      quitRequested = true
      for (const onQuit of [...handlers]) onQuit()
    },
    clear: () => handlers.clear(),
  }
}

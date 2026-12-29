/**
 * Whether a visualization frame is still running (ADR 0111). Before the page is ready, a deadline
 * runs from before navigation, is re-armed when the runtime's bootstrap message arrives and clears
 * on `ready`. After that the host pings every five seconds, and a ping nobody answers for ten
 * seconds ends the frame. Nothing else ends a frame for being slow.
 */
const FRAME_UNRESPONSIVE_TIMEOUT_MS = 10_000
const FRAME_HEARTBEAT_INTERVAL_MS = 5_000

export function createFrameLiveness(onUnresponsive: () => void) {
  let deadline: number | null = null
  let heartbeat: number | null = null
  let pingPending = false
  let ready = false

  const clearDeadline = () => {
    if (deadline === null) return
    window.clearTimeout(deadline)
    deadline = null
  }
  const armDeadline = () => {
    clearDeadline()
    deadline = window.setTimeout(() => {
      deadline = null
      onUnresponsive()
    }, FRAME_UNRESPONSIVE_TIMEOUT_MS)
  }
  const stop = () => {
    clearDeadline()
    if (heartbeat !== null) window.clearInterval(heartbeat)
    heartbeat = null
    pingPending = false
  }

  return {
    /** A document is about to load, so the load deadline runs from before it navigates. */
    begin: (armed: boolean) => {
      stop()
      ready = false
      if (armed) armDeadline()
    },
    /** The runtime started: its page gets ten more seconds to finish parsing. */
    bootstrapped: () => {
      if (!ready) armDeadline()
    },
    /** The page is ready (the first time, this starts the heartbeat); returns whether it was. */
    ready: (ping: () => void) => {
      if (ready) return false
      ready = true
      clearDeadline()
      heartbeat = window.setInterval(() => {
        // Unanswered pings share one deadline, so a hung frame is ended ten seconds after the
        // first ping it missed, not pushed back by each later one.
        if (!pingPending) {
          pingPending = true
          armDeadline()
        }
        ping()
      }, FRAME_HEARTBEAT_INTERVAL_MS)
      return true
    },
    /** Any authenticated message proves the frame is running, so it answers a pending ping. */
    alive: () => {
      if (!pingPending) return
      pingPending = false
      clearDeadline()
    },
    stop,
  }
}

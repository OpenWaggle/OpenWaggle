/**
 * Whether a visualization frame is still running (ADR 0111). A frame is ended only when it stops
 * answering. Before the page is ready, a deadline runs from before navigation and is re-armed by
 * the runtime's bootstrap message and by every message it sends after that, including the answers
 * (`pong`) to the pings the host sends every five seconds from the bootstrap on. A page whose
 * parser waits on a slow script still answers, so it is not ended for being slow; a page that
 * answers but never becomes ready is ended at a long overall cap. `ready` clears both. After that
 * the host keeps pinging, and a ping nobody answers for ten seconds ends the frame.
 */
const FRAME_UNRESPONSIVE_TIMEOUT_MS = 10_000
const FRAME_HEARTBEAT_INTERVAL_MS = 5_000
const FRAME_LOAD_CAP_MS = 60_000

export function createFrameLiveness(onUnresponsive: () => void) {
  let deadline: number | null = null
  let loadCap: number | null = null
  let heartbeat: number | null = null
  let pingPending = false
  let ready = false

  const clearDeadline = () => {
    if (deadline === null) return
    window.clearTimeout(deadline)
    deadline = null
  }
  const clearLoadCap = () => {
    if (loadCap === null) return
    window.clearTimeout(loadCap)
    loadCap = null
  }
  const expire = () => {
    deadline = null
    onUnresponsive()
  }
  const armDeadline = () => {
    clearDeadline()
    deadline = window.setTimeout(expire, FRAME_UNRESPONSIVE_TIMEOUT_MS)
  }
  const stop = () => {
    clearDeadline()
    clearLoadCap()
    if (heartbeat !== null) window.clearInterval(heartbeat)
    heartbeat = null
    pingPending = false
  }
  const startHeartbeat = (ping: () => void) => {
    if (heartbeat !== null) return
    heartbeat = window.setInterval(() => {
      // After ready, unanswered pings share one deadline, so a hung frame is ended ten seconds
      // after the first ping it missed, not pushed back by each later one. Before ready the
      // deadline already runs from the last sign of life.
      if (ready && !pingPending) {
        pingPending = true
        armDeadline()
      }
      ping()
    }, FRAME_HEARTBEAT_INTERVAL_MS)
  }

  return {
    /** A document is about to load: it gets the overall load cap, and ten seconds to start. */
    begin: (armed: boolean) => {
      stop()
      ready = false
      if (!armed) return
      armDeadline()
      loadCap = window.setTimeout(expire, FRAME_LOAD_CAP_MS)
    },
    /** The runtime started: its page gets ten more seconds, and a ping every five. */
    bootstrapped: (ping: () => void) => {
      if (ready) return
      armDeadline()
      startHeartbeat(ping)
    },
    /** The page is ready (the first time, this starts the heartbeat); returns whether it was. */
    ready: (ping: () => void) => {
      if (ready) return false
      ready = true
      clearDeadline()
      clearLoadCap()
      pingPending = false
      startHeartbeat(ping)
      return true
    },
    /**
     * Any authenticated message proves the frame is running. Before ready it re-arms the deadline;
     * after, it answers a pending ping.
     */
    alive: () => {
      if (!ready) {
        if (deadline !== null) armDeadline()
        return
      }
      if (!pingPending) return
      pingPending = false
      clearDeadline()
    },
    stop,
  }
}

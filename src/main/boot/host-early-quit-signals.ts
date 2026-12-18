/**
 * A quit signal (SIGTERM, SIGINT) that reaches a Session Host before the Host's own handling
 * listens (ADR 0090). Until a process has a listener for a signal, Node applies its default action
 * and the process ends with 143 or 130, not the Host's own code; the Host bundle installs its
 * handlers only once its 10 MB are compiled and loaded. So the boot entry (`host-boot.ts`)
 * listens first, remembering a signal, and `host-main.ts` takes it over once its own handlers
 * listen: it removes the boot entry's listeners and learns whether a signal came, which then stops
 * the Host as a later signal would. The two run from separate bundles, so they speak through
 * events on `process`; a signal before the boot entry's first line still has the default action.
 */
/** What both sides use of `process`, so a test can pass an emitter of its own. */
export interface QuitSignalTarget {
  on(event: string, listener: () => void): unknown
  once(event: string, listener: () => void): unknown
  off(event: string, listener: () => void): unknown
  emit(event: string): boolean
}

const QUIT_SIGNALS = ['SIGTERM', 'SIGINT'] as const
/** host-main asks the boot entry to stop listening, once its own handlers listen. */
const TAKE_OVER_EVENT = 'openwaggle:session-host-quit-signals-take-over'
/** The boot entry's answer while it is asked: a quit signal came before. */
const EARLY_QUIT_EVENT = 'openwaggle:session-host-early-quit'

/** Listens for quit signals until the Host takes them over; the boot entry calls it first. */
export function recordEarlyQuitSignals(target: QuitSignalTarget) {
  let received = false
  const record = () => {
    received = true
  }
  for (const signal of QUIT_SIGNALS) target.on(signal, record)
  target.once(TAKE_OVER_EVENT, () => {
    for (const signal of QUIT_SIGNALS) target.off(signal, record)
    if (received) target.emit(EARLY_QUIT_EVENT)
  })
}

/**
 * Takes quit signals over from the boot entry, once the Host's own handlers listen: whether one
 * came before. False when no boot entry listened (the Host started from `host-main.js` itself).
 */
export function takeOverEarlyQuitSignals(target: QuitSignalTarget) {
  let received = false
  const onEarlyQuit = () => {
    received = true
  }
  target.once(EARLY_QUIT_EVENT, onEarlyQuit)
  target.emit(TAKE_OVER_EVENT)
  target.off(EARLY_QUIT_EVENT, onEarlyQuit)
  return received
}

import type { JsonValue } from '@shared/types/json'

const STATE_COALESCE_MS = 50

/**
 * Coalesces the visualization state a frame reports in bursts into one delivery. `flush` delivers
 * the pending state at once, for a follow-up, an unmount or the end of the frame.
 */
export function createStateCoalescer(deliver: (state: JsonValue | null) => void) {
  let pending: JsonValue | null | undefined
  let timeout: number | null = null
  const clear = () => {
    if (timeout !== null) window.clearTimeout(timeout)
    timeout = null
    pending = undefined
  }
  const flush = () => {
    const state = pending
    clear()
    if (state !== undefined) deliver(state)
  }
  const schedule = (state: JsonValue | null) => {
    pending = state
    if (timeout !== null) return
    timeout = window.setTimeout(flush, STATE_COALESCE_MS)
  }
  return { clear, flush, schedule }
}

import { useEffect, useRef } from 'react'

/** How long typing pauses before it is saved. Anything else a person sets is saved at once. */
export const AUTOSAVE_DELAY_MS = 400

interface AutosaveState<Value> {
  timer: ReturnType<typeof setTimeout> | null
  pending: { readonly value: Value } | null
  save: (value: Value) => Promise<void>
}

function stopTimer<Value>(state: AutosaveState<Value>) {
  if (state.timer !== null) clearTimeout(state.timer)
  state.timer = null
}

function flushPending<Value>(state: AutosaveState<Value>) {
  stopTimer(state)
  const { pending } = state
  state.pending = null
  if (pending) void state.save(pending.value)
}

/**
 * Saves the latest value `delayMs` after the last `schedule`, and at once on `flush` or when the
 * page unmounts, so a change made just before leaving is not lost. `cancel` drops a value that
 * should no longer be written, such as the edit of an item being deleted.
 *
 * `save` must handle its own failure: it is not awaited.
 */
export function useAutosave<Value>(
  save: (value: Value) => Promise<void>,
  delayMs = AUTOSAVE_DELAY_MS,
) {
  const stateRef = useRef<AutosaveState<Value>>({ timer: null, pending: null, save })

  useEffect(() => {
    stateRef.current.save = save
  })

  useEffect(() => {
    const state = stateRef.current
    return () => flushPending(state)
  }, [])

  function flush() {
    flushPending(stateRef.current)
  }

  function schedule(value: Value) {
    const state = stateRef.current
    state.pending = { value }
    stopTimer(state)
    state.timer = setTimeout(() => flushPending(state), delayMs)
  }

  function cancel() {
    const state = stateRef.current
    stopTimer(state)
    state.pending = null
  }

  return { schedule, flush, cancel }
}

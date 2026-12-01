import { useEffect, useRef } from 'react'
import { prefetchSession, type SessionPrefetchTarget } from '../lib/session-prefetch'

/**
 * How long the pointer rests on a Session row before its data is read ahead. Long enough that
 * sweeping across the list reads nothing; short enough that the read lands before most clicks.
 */
export const SESSION_PREFETCH_INTENT_MS = 100

/**
 * Handlers for a row that opens a Session: resting the pointer on it, or focusing it, reads the
 * Session's data ahead so its first open paints it at once. Leaving cancels a pending read.
 */
export function useSessionPrefetchIntent(target: SessionPrefetchTarget) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  function cancel() {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
  }

  return {
    onPointerEnter: () => {
      cancel()
      timer.current = setTimeout(() => {
        timer.current = null
        prefetchSession(target)
      }, SESSION_PREFETCH_INTENT_MS)
    },
    onPointerLeave: cancel,
    onFocus: () => {
      cancel()
      prefetchSession(target)
    },
  }
}

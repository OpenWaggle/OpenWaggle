import { type FocusEvent, useEffect, useRef } from 'react'
import { prefetchSession, type SessionPrefetchTarget } from '../lib/session-prefetch'

/**
 * How long the pointer rests on a Session row before its data is read ahead. Long enough that
 * sweeping across the list reads nothing; short enough that the read lands before most clicks.
 */
export const SESSION_PREFETCH_INTENT_MS = 100

/**
 * Handlers for a row that opens a Session: resting the pointer or keyboard focus on it reads the
 * Session's data ahead so its first open paints it at once. Leaving or blurring cancels a pending
 * read. Focus waits like the pointer does: arrowing or tabbing through a list moves focus row by
 * row, and reading ahead at each one sent every row's detail, workspace and branch reads.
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

  function schedule() {
    cancel()
    timer.current = setTimeout(() => {
      timer.current = null
      prefetchSession(target)
    }, SESSION_PREFETCH_INTENT_MS)
  }

  return {
    onPointerEnter: schedule,
    onPointerLeave: cancel,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      // React bubbles focus from portaled descendants (a row's menu); only the row's own DOM counts.
      if (event.target instanceof Node && event.currentTarget.contains(event.target)) schedule()
    },
    onBlur: cancel,
  }
}

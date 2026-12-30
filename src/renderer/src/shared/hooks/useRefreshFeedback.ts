import { useEffect, useRef, useState } from 'react'

/**
 * Shortest time a user-triggered refresh spins its icon so even a fast, cached, or local read
 * gives unmistakable visual feedback instead of flashing for less than a frame.
 */
export const MIN_REFRESH_SPIN_MS = 600

/** Shared spin utility classes for refresh icons, respecting reduced-motion preferences. */
export const REFRESH_ICON_SPIN_CLASS = 'animate-spin motion-reduce:animate-none'

/**
 * Drives the visual spin state of a refresh button.
 *
 * Keeps `spinning` true while `isRefreshing` is true and for at least `MIN_REFRESH_SPIN_MS` after
 * `trigger()` is called on click, so fast refreshes still give clear visual feedback while slow
 * refreshes keep spinning seamlessly until the underlying work settles.
 */
export function useRefreshFeedback(isRefreshing = false) {
  const [pulsing, setPulsing] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  function trigger() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
    }
    setPulsing(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setPulsing(false)
    }, MIN_REFRESH_SPIN_MS)
  }

  return {
    spinning: isRefreshing || pulsing,
    trigger,
  }
}

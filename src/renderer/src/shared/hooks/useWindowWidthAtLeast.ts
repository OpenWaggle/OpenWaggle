import { useSyncExternalStore } from 'react'
import { observeInterfaceScale, rootFontPx } from '@/shared/lib/appearance-preferences-runtime'

/** A resize, or an interface scale change. */
function subscribe(callback: () => void) {
  window.addEventListener('resize', callback)
  const stopObserving = observeInterfaceScale(callback)
  return () => {
    window.removeEventListener('resize', callback)
    stopObserving()
  }
}

/**
 * Whether the window is at least `rem` wide at the interface scale in use. A media query's `rem`
 * is the browser's default size, so it would not follow the scale; content drawn at 125% needs
 * 125% of the room.
 */
export function useWindowWidthAtLeast(rem: number) {
  return useSyncExternalStore(subscribe, () => window.innerWidth >= rem * rootFontPx())
}

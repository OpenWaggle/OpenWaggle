import { useSyncExternalStore } from 'react'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'

/** Viewport width at or below which the left sidebar becomes a slide-over sheet (matches `max-md`). */
export const SIDEBAR_MOBILE_BREAKPOINT_PX = 767
export const SIDEBAR_MOBILE_MEDIA_QUERY = `(max-width: ${String(SIDEBAR_MOBILE_BREAKPOINT_PX)}px)`

const DEFAULT_VIEWPORT_WIDTH_PX = 1200

/** Synchronous mobile-breakpoint check for stores and keyboard handlers outside React renders. */
export function isSidebarMobileViewport() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(SIDEBAR_MOBILE_MEDIA_QUERY).matches
}

/** Reactive subscription to the narrow-viewport sidebar sheet breakpoint. */
export function useIsSidebarMobile() {
  return useMediaQuery(SIDEBAR_MOBILE_MEDIA_QUERY)
}

/** True only when the desktop sidebar is docked open beside the main header. */
export function useSidebarDockedOpen(sidebarOpen: boolean) {
  const isMobile = useIsSidebarMobile()
  return sidebarOpen && !isMobile
}

function subscribeToViewportWidth(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('resize', callback)
  return () => window.removeEventListener('resize', callback)
}

function readViewportWidth() {
  return typeof window === 'undefined' ? DEFAULT_VIEWPORT_WIDTH_PX : window.innerWidth
}

function getServerViewportWidth() {
  return DEFAULT_VIEWPORT_WIDTH_PX
}

/** Tracks `window.innerWidth` so docked sidebar widths clamp live when the window resizes. */
export function useViewportWidth() {
  return useSyncExternalStore(subscribeToViewportWidth, readViewportWidth, getServerViewportWidth)
}

import type { PointerEvent, RefObject } from 'react'
import { SIDEBAR_DRAG_MOVE_THRESHOLD_PX, SIDEBAR_RESIZE_BODY_CLASS } from '../lib/sidebar-width'

export interface SidebarResizeElements {
  readonly outer: HTMLDivElement
  readonly nav: HTMLElement
  readonly handle: HTMLElement
}

export interface SidebarResizeBounds {
  readonly minWidth: number
  readonly maxWidth: number
}

export interface TrackedPointerDrag {
  readonly elements: SidebarResizeElements
  readonly pointerId: number
  readonly startX: number
  readonly onBlur: () => void
  pendingX: number
  moved: boolean
  rafId: number | null
}

export function capturePointerSafely(target: HTMLElement, pointerId: number) {
  if (typeof target.setPointerCapture !== 'function') return
  try {
    target.setPointerCapture(pointerId)
  } catch {
    // Synthetic pointer events in tests may not have an active pointer id to capture.
  }
}

export function releasePointerSafely(target: HTMLElement, pointerId: number) {
  if (
    typeof target.hasPointerCapture !== 'function' ||
    typeof target.releasePointerCapture !== 'function'
  ) {
    return
  }
  try {
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  } catch {
    // Ignore already-released pointer captures on blur or unmount.
  }
}

export function setSidebarDragChrome(elements: SidebarResizeElements, active: boolean) {
  if (active) {
    elements.outer.style.setProperty('transition-duration', '0ms')
    elements.nav.style.setProperty('transition-duration', '0ms')
    elements.handle.dataset.dragging = ''
    document.body.classList.add(SIDEBAR_RESIZE_BODY_CLASS)
    return
  }
  elements.outer.style.removeProperty('transition-duration')
  elements.nav.style.removeProperty('transition-duration')
  delete elements.handle.dataset.dragging
  delete elements.outer.dataset.sidebarDragState
  document.body.classList.remove(SIDEBAR_RESIZE_BODY_CLASS)
}

export function applyDockedSidebarWidths(
  outer: HTMLDivElement,
  nav: HTMLElement,
  outerPx: number,
  navPx: number,
) {
  outer.style.setProperty('width', `${String(outerPx)}px`)
  nav.style.setProperty('width', `${String(navPx)}px`)
}

export function setSidebarDragState(outer: HTMLDivElement, state: 'collapsed' | 'expanded') {
  outer.dataset.sidebarDragState = state
}

export function teardownTrackedSidebarDrag<T extends TrackedPointerDrag>(
  dragRef: RefObject<T | null>,
  commit: boolean,
  flush: (active: T) => void,
) {
  const active = dragRef.current
  if (active === null) return null
  if (active.rafId !== null) {
    window.cancelAnimationFrame(active.rafId)
    active.rafId = null
  }
  if (commit) flush(active)
  dragRef.current = null
  window.removeEventListener('blur', active.onBlur)
  releasePointerSafely(active.elements.handle, active.pointerId)
  setSidebarDragChrome(active.elements, false)
  return active
}

export function trackSidebarDragMove<T extends TrackedPointerDrag>(
  event: PointerEvent<HTMLElement>,
  dragRef: RefObject<T | null>,
  flush: (active: T) => void,
) {
  const active = dragRef.current
  if (active === null || active.pointerId !== event.pointerId) return
  event.preventDefault()
  active.pendingX = event.clientX
  if (Math.abs(event.clientX - active.startX) > SIDEBAR_DRAG_MOVE_THRESHOLD_PX) {
    active.moved = true
  }
  if (active.rafId !== null) return
  active.rafId = window.requestAnimationFrame(() => {
    active.rafId = null
    if (dragRef.current === active) flush(active)
  })
}

export function trackSidebarDragEnd<T extends TrackedPointerDrag>(
  event: PointerEvent<HTMLElement>,
  dragRef: RefObject<T | null>,
  commit: boolean,
  finish: (shouldCommit: boolean, restoreDom: boolean) => void,
) {
  const active = dragRef.current
  if (active === null || active.pointerId !== event.pointerId) return
  event.preventDefault()
  if (commit) active.pendingX = event.clientX
  finish(commit, true)
}

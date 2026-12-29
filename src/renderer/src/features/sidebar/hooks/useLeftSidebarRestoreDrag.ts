import { type PointerEvent, type RefObject, useEffect, useRef } from 'react'
import {
  clampSidebarWidth,
  SIDEBAR_DRAG_MOVE_THRESHOLD_PX,
  shouldRestoreSidebarOnDrag,
} from '../lib/sidebar-width'
import {
  applyDockedSidebarWidths,
  capturePointerSafely,
  releasePointerSafely,
  type SidebarResizeBounds,
  type SidebarResizeElements,
  setSidebarDragChrome,
  setSidebarDragState,
  trackSidebarDragEnd,
  trackSidebarDragMove,
} from './left-sidebar-drag-dom'

interface ActiveRestoreDrag {
  readonly elements: SidebarResizeElements
  readonly pointerId: number
  readonly startX: number
  readonly minWidth: number
  readonly maxWidth: number
  readonly onBlur: () => void
  pendingX: number
  width: number
  moved: boolean
  restorePending: boolean
  rafId: number | null
}

export interface LeftSidebarRestoreDragOptions {
  readonly outerRef: RefObject<HTMLDivElement | null>
  readonly navRef: RefObject<HTMLElement | null>
  readonly bounds: SidebarResizeBounds
  readonly savedWidth: number
  readonly onRestore: (widthPx?: number) => void
}

function flushRestoreDrag(active: ActiveRestoreDrag) {
  const delta = active.pendingX - active.startX
  if (Math.abs(delta) > SIDEBAR_DRAG_MOVE_THRESHOLD_PX) active.moved = true
  const shouldRestore = shouldRestoreSidebarOnDrag(delta)
  active.restorePending = shouldRestore
  const previewWidth = clampSidebarWidth(active.pendingX, active.minWidth, active.maxWidth)
  active.width = previewWidth
  setSidebarDragState(active.elements.outer, shouldRestore ? 'expanded' : 'collapsed')
  if (shouldRestore) {
    applyDockedSidebarWidths(active.elements.outer, active.elements.nav, previewWidth, previewWidth)
  } else {
    applyDockedSidebarWidths(active.elements.outer, active.elements.nav, 0, active.minWidth)
  }
}

/**
 * Pointer controller for the collapsed left-edge handle: click to reopen at the saved width, or
 * drag right past the restore threshold to pull the sidebar open to a chosen width.
 */
export function useLeftSidebarRestoreDrag(options: LeftSidebarRestoreDragOptions) {
  const dragRef = useRef<ActiveRestoreDrag | null>(null)
  const suppressClickRef = useRef(false)
  const latestRef = useRef(options)

  useEffect(() => {
    latestRef.current = options
  })

  function finish(commit: boolean) {
    const active = dragRef.current
    if (active === null) return
    if (active.rafId !== null) {
      window.cancelAnimationFrame(active.rafId)
      active.rafId = null
    }
    if (commit) flushRestoreDrag(active)
    dragRef.current = null
    window.removeEventListener('blur', active.onBlur)
    releasePointerSafely(active.elements.handle, active.pointerId)
    setSidebarDragChrome(active.elements, false)

    if (commit && active.moved && active.restorePending) {
      suppressClickRef.current = true
      applyDockedSidebarWidths(
        active.elements.outer,
        active.elements.nav,
        active.width,
        active.width,
      )
      latestRef.current.onRestore(active.width)
      return
    }
    suppressClickRef.current = commit && active.moved
    applyDockedSidebarWidths(
      active.elements.outer,
      active.elements.nav,
      0,
      latestRef.current.savedWidth,
    )
  }

  useEffect(() => () => finish(false), [])

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || event.pointerType === 'touch' || dragRef.current !== null) return
    const outer = options.outerRef.current
    const nav = options.navRef.current
    if (outer === null || nav === null) return

    event.preventDefault()
    event.stopPropagation()

    const elements: SidebarResizeElements = { outer, nav, handle: event.currentTarget }
    capturePointerSafely(event.currentTarget, event.pointerId)
    setSidebarDragChrome(elements, true)
    setSidebarDragState(outer, 'collapsed')

    const onBlur = () => finish(false)
    window.addEventListener('blur', onBlur)
    dragRef.current = {
      elements,
      pointerId: event.pointerId,
      startX: event.clientX,
      minWidth: options.bounds.minWidth,
      maxWidth: options.bounds.maxWidth,
      onBlur,
      pendingX: event.clientX,
      width: options.bounds.minWidth,
      moved: false,
      restorePending: false,
      rafId: null,
    }
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    trackSidebarDragMove(event, dragRef, flushRestoreDrag)
  }

  function onPointerEnd(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    trackSidebarDragEnd(event, dragRef, commit, finish)
  }

  return {
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (suppressClickRef.current) {
        suppressClickRef.current = false
        event.preventDefault()
        return
      }
      latestRef.current.onRestore()
    },
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, true),
    onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, false),
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, false),
  }
}

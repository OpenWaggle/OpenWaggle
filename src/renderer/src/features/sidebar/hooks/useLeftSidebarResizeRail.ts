import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useRef } from 'react'
import {
  clampSidebarWidth,
  SIDEBAR_DRAG_MOVE_THRESHOLD_PX,
  SIDEBAR_KEYBOARD_STEP_PX,
  shouldCollapseSidebarOnDrag,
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

interface ActiveResizeDrag {
  readonly elements: SidebarResizeElements
  readonly pointerId: number
  readonly startX: number
  readonly startWidth: number
  readonly minWidth: number
  readonly maxWidth: number
  readonly onBlur: () => void
  pendingX: number
  width: number
  moved: boolean
  collapsePending: boolean
  rafId: number | null
}

export interface LeftSidebarResizeRailOptions {
  readonly outerRef: RefObject<HTMLDivElement | null>
  readonly navRef: RefObject<HTMLElement | null>
  readonly bounds: SidebarResizeBounds
  readonly currentWidth: number
  readonly open: boolean
  readonly onCommitWidth: (widthPx: number) => void
  readonly onCollapse: () => void
  readonly onResetWidth: () => void
}

function flushResizeDrag(active: ActiveResizeDrag) {
  const delta = active.pendingX - active.startX
  if (Math.abs(delta) > SIDEBAR_DRAG_MOVE_THRESHOLD_PX) active.moved = true
  const rawWidth = active.startWidth + delta
  const nextWidth = clampSidebarWidth(rawWidth, active.minWidth, active.maxWidth)
  const shouldCollapse = shouldCollapseSidebarOnDrag(rawWidth, active.minWidth)
  active.width = nextWidth
  active.collapsePending = shouldCollapse
  setSidebarDragState(active.elements.outer, shouldCollapse ? 'collapsed' : 'expanded')
  if (shouldCollapse) {
    applyDockedSidebarWidths(active.elements.outer, active.elements.nav, 0, active.minWidth)
  } else {
    applyDockedSidebarWidths(active.elements.outer, active.elements.nav, nextWidth, nextWidth)
  }
}

/**
 * Pointer + keyboard controller for dragging the left sidebar's right border wider/narrower,
 * pulling it past the floor to collapse it, or double-clicking to reset to the default width.
 */
export function useLeftSidebarResizeRail(options: LeftSidebarResizeRailOptions) {
  const dragRef = useRef<ActiveResizeDrag | null>(null)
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
    if (commit) flushResizeDrag(active)
    dragRef.current = null
    window.removeEventListener('blur', active.onBlur)
    releasePointerSafely(active.elements.handle, active.pointerId)
    setSidebarDragChrome(active.elements, false)

    const current = latestRef.current
    if (!commit) {
      applyDockedSidebarWidths(
        active.elements.outer,
        active.elements.nav,
        current.open ? current.currentWidth : 0,
        current.currentWidth,
      )
      return
    }

    suppressClickRef.current = active.moved
    if (active.moved && active.collapsePending) {
      applyDockedSidebarWidths(active.elements.outer, active.elements.nav, 0, current.currentWidth)
      current.onCollapse()
      return
    }
    if (active.moved) {
      applyDockedSidebarWidths(
        active.elements.outer,
        active.elements.nav,
        active.width,
        active.width,
      )
      current.onCommitWidth(active.width)
      return
    }
    applyDockedSidebarWidths(
      active.elements.outer,
      active.elements.nav,
      active.startWidth,
      active.startWidth,
    )
  }

  // Abandon a live drag if the sidebar collapses externally (e.g. Mod+B) or unmounts.
  useEffect(() => {
    if (!options.open && dragRef.current !== null) finish(false)
  }, [options.open])

  useEffect(() => () => finish(false), [])

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !options.open || dragRef.current !== null) return
    const outer = options.outerRef.current
    const nav = options.navRef.current
    if (outer === null || nav === null) return

    event.preventDefault()
    event.stopPropagation()

    const measured = outer.getBoundingClientRect().width
    const startWidth =
      measured > 0
        ? clampSidebarWidth(measured, options.bounds.minWidth, options.bounds.maxWidth)
        : options.currentWidth
    const elements: SidebarResizeElements = { outer, nav, handle: event.currentTarget }
    capturePointerSafely(event.currentTarget, event.pointerId)
    setSidebarDragChrome(elements, true)
    setSidebarDragState(outer, 'expanded')
    applyDockedSidebarWidths(outer, nav, startWidth, startWidth)

    const onBlur = () => finish(false)
    window.addEventListener('blur', onBlur)
    dragRef.current = {
      elements,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      minWidth: options.bounds.minWidth,
      maxWidth: options.bounds.maxWidth,
      onBlur,
      pendingX: event.clientX,
      width: startWidth,
      moved: false,
      collapsePending: false,
      rafId: null,
    }
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    trackSidebarDragMove(event, dragRef, flushResizeDrag)
  }

  function onPointerEnd(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    trackSidebarDragEnd(event, dragRef, commit, finish)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Home') {
      event.preventDefault()
      options.onResetWidth()
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.key === 'ArrowLeft' ? -SIDEBAR_KEYBOARD_STEP_PX : SIDEBAR_KEYBOARD_STEP_PX
    const nextWidth = clampSidebarWidth(
      options.currentWidth + step,
      options.bounds.minWidth,
      options.bounds.maxWidth,
    )
    if (nextWidth !== options.currentWidth) options.onCommitWidth(nextWidth)
  }

  return {
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (!suppressClickRef.current) return
      suppressClickRef.current = false
      event.preventDefault()
    },
    onDoubleClick(event: React.MouseEvent<HTMLButtonElement>) {
      event.preventDefault()
      options.onResetWidth()
    },
    onKeyDown,
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, true),
    onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, false),
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => onPointerEnd(event, false),
  }
}

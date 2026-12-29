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
  type SidebarResizeBounds,
  type SidebarResizeElements,
  setSidebarDragChrome,
  setSidebarDragState,
  type TrackedPointerDrag,
  teardownTrackedSidebarDrag,
  trackSidebarDragEnd,
  trackSidebarDragMove,
} from './left-sidebar-drag-dom'

interface ActiveResizeDrag extends TrackedPointerDrag {
  readonly startWidth: number
  readonly minWidth: number
  readonly maxWidth: number
  width: number
  collapsePending: boolean
}

export interface LeftSidebarResizeRailOptions {
  readonly outerRef: RefObject<HTMLDivElement | null>
  readonly navRef: RefObject<HTMLElement | null>
  readonly bounds: SidebarResizeBounds
  readonly currentWidth: number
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
 * pulling it past the floor to collapse it, or double-clicking / pressing Home to reset.
 */
export function useLeftSidebarResizeRail(options: LeftSidebarResizeRailOptions) {
  const dragRef = useRef<ActiveResizeDrag | null>(null)
  const suppressClickRef = useRef(false)
  const latestRef = useRef(options)

  useEffect(() => {
    latestRef.current = options
  })

  function finish(commit: boolean, restoreDom: boolean) {
    const active = teardownTrackedSidebarDrag(dragRef, commit, flushResizeDrag)
    if (active === null) return

    const current = latestRef.current
    if (!commit) {
      // Unmount cleanup runs after React committed the next layout (e.g. collapsed 0px or mobile
      // sheet); skip writing widths back so a mid-drag collapse never leaves a blank column.
      if (restoreDom) {
        applyDockedSidebarWidths(
          active.elements.outer,
          active.elements.nav,
          current.currentWidth,
          current.currentWidth,
        )
      }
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
      if (active.width !== current.currentWidth) current.onCommitWidth(active.width)
      return
    }
    applyDockedSidebarWidths(
      active.elements.outer,
      active.elements.nav,
      active.startWidth,
      active.startWidth,
    )
  }

  useEffect(() => () => finish(false, false), [])

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragRef.current !== null) return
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

    const onBlur = () => finish(false, true)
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

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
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
    onClick(event: React.MouseEvent<HTMLDivElement>) {
      if (!suppressClickRef.current) return
      suppressClickRef.current = false
      event.preventDefault()
    },
    onDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
      event.preventDefault()
      options.onResetWidth()
    },
    onKeyDown,
    onPointerDown,
    onPointerMove: (event: PointerEvent<HTMLDivElement>) =>
      trackSidebarDragMove(event, dragRef, flushResizeDrag),
    onPointerUp: (event: PointerEvent<HTMLDivElement>) =>
      trackSidebarDragEnd(event, dragRef, true, finish),
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) =>
      trackSidebarDragEnd(event, dragRef, false, finish),
    onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) =>
      trackSidebarDragEnd(event, dragRef, false, finish),
  }
}

import { type RefObject, useLayoutEffect } from 'react'

export type PopoverPlacement =
  | 'top-start'
  | 'top-end'
  | 'bottom-start'
  | 'bottom-end'
  | 'right-start'

/** Places a shown panel beside its trigger itself, for a panel no `PopoverPlacement` describes. */
export type PanelPlacer = (panel: HTMLElement, trigger: HTMLElement) => void

const VIEWPORT_INSET_PX = 8
const VIEWPORT_TOTAL_INSET_PX = 16
const TRIGGER_GAP_PX = 4
/**
 * With a coarse pointer the panel keeps 12px from its trigger's row, so its choices and the
 * controls beside the trigger, with their 40px hit areas, stay 8px apart.
 */
const COARSE_TRIGGER_GAP_PX = 12

function triggerGap() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
    ? COARSE_TRIGGER_GAP_PX
    : TRIGGER_GAP_PX
}

function placePanel(panel: HTMLElement, trigger: HTMLElement, placement: PopoverPlacement) {
  const anchor = trigger.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  const gap = triggerGap()
  const maximumTop = Math.max(
    VIEWPORT_INSET_PX,
    window.innerHeight - bounds.height - VIEWPORT_INSET_PX,
  )
  const maximumLeft = Math.max(
    VIEWPORT_INSET_PX,
    window.innerWidth - bounds.width - VIEWPORT_INSET_PX,
  )
  if (placement === 'right-start') {
    const sidebar = trigger.closest('aside, nav[aria-label="Sidebar"]')
    const rightEdge = sidebar ? sidebar.getBoundingClientRect().right : anchor.right
    const rightLeft = rightEdge + gap + TRIGGER_GAP_PX
    const left =
      rightLeft + bounds.width <= window.innerWidth - VIEWPORT_INSET_PX
        ? rightLeft
        : anchor.left - bounds.width - gap
    const top = Math.max(VIEWPORT_INSET_PX, Math.min(anchor.top - TRIGGER_GAP_PX, maximumTop))
    panel.style.top = `${String(top)}px`
    panel.style.left = `${String(Math.max(VIEWPORT_INSET_PX, Math.min(left, maximumLeft)))}px`
    return
  }
  const below = anchor.bottom + gap
  const above = anchor.top - bounds.height - gap
  const preferAbove = placement.startsWith('top')
  const preferredTop = preferAbove ? above : below
  const alternateTop = preferAbove ? below : above
  const top =
    preferredTop >= VIEWPORT_INSET_PX && preferredTop <= maximumTop ? preferredTop : alternateTop
  const left = placement.endsWith('end') ? anchor.right - bounds.width : anchor.left
  panel.style.top = `${String(Math.max(VIEWPORT_INSET_PX, Math.min(top, maximumTop)))}px`
  panel.style.left = `${String(Math.max(VIEWPORT_INSET_PX, Math.min(left, maximumLeft)))}px`
}

/**
 * Native popovers escape clipping without moving DOM ownership away from the trigger. The panel is
 * at most the window's width less its inset, or `maxWidth` when that is less.
 */
export function useTopLayerPopover(input: {
  readonly enabled: boolean
  readonly containerRef: RefObject<HTMLElement | null>
  readonly panelRef: RefObject<HTMLElement | null>
  /** A placer must keep one identity (a module function): the effect re-runs when it changes. */
  readonly placement: PopoverPlacement | PanelPlacer
  readonly maxWidth?: string
}) {
  const { enabled, containerRef, panelRef, placement, maxWidth } = input
  useLayoutEffect(() => {
    const container = containerRef.current
    const panel = panelRef.current
    if (!enabled || !container || !panel) return
    Object.assign(panel.style, {
      position: 'fixed',
      inset: 'auto',
      margin: '0',
      maxHeight: `calc(100vh - ${String(VIEWPORT_TOTAL_INSET_PX)}px)`,
      maxWidth: `min(${maxWidth ?? '100vw'}, calc(100vw - ${String(VIEWPORT_TOTAL_INSET_PX)}px))`,
      overflowY: 'auto',
    })
    // jsdom has no top layer. Real Electron supports the native popover API.
    if (typeof panel.showPopover === 'function') {
      if (!panel.matches(':popover-open')) panel.showPopover()
    } else panel.style.display = 'block'
    const reposition = () =>
      typeof placement === 'function'
        ? placement(panel, container)
        : placePanel(panel, container, placement)
    reposition()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reposition)
    observer?.observe(panel)
    // The trigger moves when anything around it changes size: a queued message arriving above a
    // docked card grows the card's ancestors, not the card.
    for (
      let box: Element | null = container;
      box && box !== document.body;
      box = box.parentElement
    ) {
      observer?.observe(box)
    }
    window.addEventListener('resize', reposition)
    document.addEventListener('scroll', reposition, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', reposition)
      document.removeEventListener('scroll', reposition, true)
      if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) {
        panel.hidePopover()
      }
    }
  }, [containerRef, enabled, maxWidth, panelRef, placement])
}

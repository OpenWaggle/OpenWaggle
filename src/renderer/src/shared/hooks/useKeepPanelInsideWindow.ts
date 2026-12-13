import { type RefObject, useLayoutEffect } from 'react'
import {
  type FitBox,
  fitPanelInside,
  intersectBoxes,
  type PanelPlacement,
} from '@/shared/lib/panel-fit'

/**
 * The inline properties a fitted panel gets, restored before each measure. `translate` and
 * `transform` go while it is fitted: the place it is given is where its box is to be, and a
 * centring shift its classes apply (`-translate-x-1/2`) would move it again.
 */
const FITTED_PROPERTIES = [
  'top',
  'right',
  'bottom',
  'left',
  'margin',
  'max-width',
  'max-height',
  'overflow-y',
  'translate',
  'transform',
] as const
const CLIPPING_OVERFLOW = new Set(['hidden', 'auto', 'scroll', 'clip'])

/** The inline values each fitted panel had before it was moved, and the ones it was given. */
const placedStyles = new WeakMap<
  HTMLElement,
  { readonly saved: ReadonlyMap<string, string>; readonly given: ReadonlyMap<string, string> }
>()

function inlineValues(panel: HTMLElement) {
  return new Map(
    FITTED_PROPERTIES.map((property) => [property, panel.style.getPropertyValue(property)]),
  )
}

/**
 * Puts back what the panel had before it was fitted, on each property that still holds what the
 * fit gave it. One its component has written since, as the `@` list's place when its caret moves,
 * is the component's: putting the old value back left the list where the caret was.
 */
function restorePlacedStyle(panel: HTMLElement) {
  const placed = placedStyles.get(panel)
  if (placed === undefined) return
  for (const [property, value] of placed.saved) {
    // An empty value removes the property, so the panel's classes and own style apply again.
    if (panel.style.getPropertyValue(property) === placed.given.get(property)) {
      panel.style.setProperty(property, value)
    }
  }
  placedStyles.delete(panel)
}

function viewportBox() {
  const box: FitBox = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight }
  return box
}

/**
 * Where a panel may draw: the window, less every ancestor of its anchor that clips overflow on an
 * axis. A fixed panel (a portal's) is clipped by the window only.
 */
function drawableBounds(anchor: Element | null, fixed: boolean) {
  let bounds = viewportBox()
  if (fixed || anchor === null) return bounds
  let element = anchor.parentElement
  while (element !== null && element !== document.documentElement) {
    const style = getComputedStyle(element)
    const clipsAcross = CLIPPING_OVERFLOW.has(style.overflowX)
    const clipsDown = CLIPPING_OVERFLOW.has(style.overflowY)
    if (clipsAcross || clipsDown) {
      const box = element.getBoundingClientRect()
      bounds = intersectBoxes(bounds, {
        top: clipsDown ? box.top : bounds.top,
        bottom: clipsDown ? box.bottom : bounds.bottom,
        left: clipsAcross ? box.left : bounds.left,
        right: clipsAcross ? box.right : bounds.right,
      })
    }
    element = element.parentElement
  }
  return bounds
}

/** Viewport coordinates to the panel's own: its offset parent's padding box, or the window. */
function placementOrigin(panel: HTMLElement, fixed: boolean) {
  const parent = panel.offsetParent
  if (fixed || !(parent instanceof HTMLElement)) return { top: 0, left: 0 }
  const box = parent.getBoundingClientRect()
  return {
    top: box.top + parent.clientTop - parent.scrollTop,
    left: box.left + parent.clientLeft - parent.scrollLeft,
  }
}

function applyPlacement(panel: HTMLElement, placement: PanelPlacement, fixed: boolean) {
  const saved = inlineValues(panel)
  const origin = placementOrigin(panel, fixed)
  panel.style.setProperty('left', `${String(placement.left - origin.left)}px`)
  panel.style.setProperty('top', `${String(placement.top - origin.top)}px`)
  panel.style.setProperty('right', 'auto')
  panel.style.setProperty('bottom', 'auto')
  panel.style.setProperty('margin', '0')
  panel.style.setProperty('translate', 'none')
  panel.style.setProperty('transform', 'none')
  if (placement.maxWidth !== null) {
    panel.style.setProperty('max-width', `${String(placement.maxWidth)}px`)
  }
  if (placement.maxHeight !== null) {
    panel.style.setProperty('max-height', `${String(placement.maxHeight)}px`)
    panel.style.setProperty('overflow-y', 'auto')
  }
  placedStyles.set(panel, { saved, given: inlineValues(panel) })
}

function boxOf(element: Element) {
  const { top, right, bottom, left } = element.getBoundingClientRect()
  const box: FitBox = { top, right, bottom, left }
  return box
}

/** A caret has no width: a suggestion list hangs from the point where the typed word starts. */
export interface PanelAnchorPoint {
  readonly top: number
  readonly left: number
}

/**
 * Keeps an open menu or popover inside the window (`docs/specs/session-pop-out.md`, "Content at
 * 420px"). Its classes place it; when that place is past the window's edge, or past an ancestor
 * that clips it, the panel moves to the anchor's other edge or side, and scrolls inside itself
 * when no side holds all of it. Where it fits, 8px inside the window, nothing changes. Measured again when the panel, the
 * anchor, an ancestor of the anchor or the window changes size.
 */
export function useKeepPanelInsideWindow(input: {
  readonly enabled: boolean
  readonly panelRef: RefObject<HTMLElement | null>
  readonly anchorRef: RefObject<Element | null>
  /** Anchors the panel to this point instead of `anchorRef`'s box. */
  readonly anchorPoint?: PanelAnchorPoint
}) {
  const { enabled, panelRef, anchorRef } = input
  const pointTop = input.anchorPoint?.top ?? null
  const pointLeft = input.anchorPoint?.left ?? null
  useLayoutEffect(() => {
    const panel = panelRef.current
    const anchor = anchorRef.current
    if (!enabled || panel === null || (anchor === null && pointTop === null)) return
    const fit = () => {
      restorePlacedStyle(panel)
      const fixed = getComputedStyle(panel).position === 'fixed'
      const anchorBox =
        pointTop !== null && pointLeft !== null
          ? { top: pointTop, bottom: pointTop, left: pointLeft, right: pointLeft }
          : anchor === null
            ? null
            : boxOf(anchor)
      if (anchorBox === null) return
      const placement = fitPanelInside({
        panel: boxOf(panel),
        anchor: anchorBox,
        bounds: drawableBounds(anchor, fixed),
      })
      if (placement !== null) applyPlacement(panel, placement, fixed)
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(panel)
    if (anchor !== null) observer?.observe(anchor)
    /*
     * An ancestor changing size can move the anchor without resizing it. A window's `resize` comes
     * before the chat's size attributes follow it, so the toolbar is laid out once more after this
     * fit, its menu trigger 60px to the right and the menu past the window.
     */
    for (let above = anchor?.parentElement ?? null; above !== null; above = above.parentElement) {
      if (above === document.body) break
      observer?.observe(above)
    }
    window.addEventListener('resize', fit)
    // A panel that animates in was measured mid-animation, its box scaled or shifted by it, and a
    // keyframe beats the inline `transform: none`: measured again once it ends. Its own animation
    // only: the events bubble, and a menu item's hover colour ends a transition on every item the
    // pointer crosses. No panel animates in today.
    const fitAfterOwnAnimation = (event: Event) => {
      if (event.target === panel) fit()
    }
    panel.addEventListener('animationend', fitAfterOwnAnimation)
    panel.addEventListener('transitionend', fitAfterOwnAnimation)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', fit)
      panel.removeEventListener('animationend', fitAfterOwnAnimation)
      panel.removeEventListener('transitionend', fitAfterOwnAnimation)
      restorePlacedStyle(panel)
    }
  }, [anchorRef, enabled, panelRef, pointLeft, pointTop])
}

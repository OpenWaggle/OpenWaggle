import { type RefObject, useEffect } from 'react'
import { DOCKED_FOLD_TOGGLE_ATTRIBUTE } from './useDockedCardFold'

/** A click's `detail` when it starts a chain of clicks: the system's click count. */
const FIRST_CLICK_DETAIL = 1
/**
 * How far apart two clicks of one chain can be, longer than each system's default double-click time
 * (macOS lets the user set a longer one). A later click whose chain's previous click the page saw
 * longer ago than this began its chain where the page could not see it.
 */
const CHAIN_GAP_MS = 1000

/** The fold toggle of a card in `dock` that `target` is in, if it is in one. */
function foldToggleOf(dock: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element) || !dock.contains(target)) return null
  return target.closest(`[${DOCKED_FOLD_TOGGLE_ATTRIBUTE}]`)
}

/** Whether `target` is a fold toggle of a card in `dock`. */
function isFoldToggle(dock: HTMLElement, target: EventTarget | null) {
  return foldToggleOf(dock, target) !== null
}

/** Whether `event`'s point is inside `box`, a box with a size. */
function pointIn(box: DOMRect | null, event: MouseEvent): box is DOMRect {
  if (!box || box.width === 0 || box.height === 0) return false
  const across = event.clientX >= box.left && event.clientX <= box.right
  return across && event.clientY >= box.top && event.clientY <= box.bottom
}

/**
 * The dock's guard for its fold toggles. A toggle opens or folds its card, and what is around it
 * moves, so the rest of a double-click lands on whatever is there now: the opened card's own toggle
 * (open, then folded again, which reads as a dead button), a queued message's Dismiss, a summary's
 * Summarize. It follows the system's click chain (`detail`, its click count, which also holds the
 * system's double-click interval): in a chain whose first click is on a toggle, the toggle acts
 * once and every later click of the chain reaches nothing. A chain that starts anywhere else is
 * never touched, nor is a keyboard or script click (`detail` 0). It listens on the document, so a
 * chain that starts outside the dock is seen as such. A held Enter on a toggle acts once, not at
 * the key-repeat rate. Capture listeners only: every control keeps its own handling.
 *
 * Not every chain's first click reaches the page: on macOS the click that brings an inactive window
 * forward does not, nor does one on a disabled button. So a chain also ends when the window loses
 * focus, and when its previous click is more than `CHAIN_GAP_MS` old: a later click is then a new
 * chain the page joined late, never held back.
 *
 * A second click slower than the system's double-click time starts a chain of its own, so within
 * `CHAIN_GAP_MS` of a toggle's click a press or click inside the box the toggle had, on anything
 * but a fold toggle, reaches nothing either: a question opened above an opened queue put a choice
 * where its Answer line's toggle was, and a click 700 ms after Answer checked that choice. Held back,
 * such a click still starts its own chain, whose later clicks reach their controls once the second
 * has passed.
 */
export function useFoldDoubleClickGuard(dockRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const dock = dockRef.current
    if (!dock) return
    const page = dock.ownerDocument
    const view = page.defaultView
    if (!view) return
    let chainOnToggle = false
    let previousClickAt = Number.NEGATIVE_INFINITY
    // The box of the toggle the last chain began on, as it was before its card moved anything, and
    // when that click was. Clicks held back after it do not move the time on.
    let toggleClick: { readonly box: DOMRect; readonly at: number } | null = null
    const endChain = () => {
      chainOnToggle = false
      toggleClick = null
    }
    const stop = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const movedUnder = (event: MouseEvent) =>
      toggleClick !== null &&
      view.performance.now() - toggleClick.at <= CHAIN_GAP_MS &&
      pointIn(toggleClick.box, event) &&
      !isFoldToggle(dock, event.target)
    const guardPress = (event: MouseEvent) => {
      if (movedUnder(event)) stop(event)
    }
    const guardClick = (event: MouseEvent) => {
      if (event.detail < FIRST_CLICK_DETAIL) return
      const moved = movedUnder(event)
      const now = view.performance.now()
      const sincePrevious = now - previousClickAt
      previousClickAt = now
      if (moved) {
        stop(event)
        // A held-back first click starts a chain that did not begin on a toggle, and the system
        // counts its later clicks on from it. The toggle's box and time still hold.
        if (event.detail === FIRST_CLICK_DETAIL) chainOnToggle = false
        return
      }
      if (event.detail === FIRST_CLICK_DETAIL) {
        const toggle = foldToggleOf(dock, event.target)
        chainOnToggle = toggle !== null
        toggleClick = toggle ? { box: toggle.getBoundingClientRect(), at: now } : null
        return
      }
      if (sincePrevious > CHAIN_GAP_MS) endChain()
      if (chainOnToggle) stop(event)
    }
    const guardHeldKey = (event: KeyboardEvent) => {
      if (event.repeat && event.key === 'Enter' && isFoldToggle(dock, event.target)) {
        event.preventDefault()
      }
    }
    page.addEventListener('click', guardClick, { capture: true })
    page.addEventListener('pointerdown', guardPress, { capture: true })
    page.addEventListener('mousedown', guardPress, { capture: true })
    view.addEventListener('blur', endChain)
    dock.addEventListener('keydown', guardHeldKey, { capture: true })
    return () => {
      page.removeEventListener('click', guardClick, { capture: true })
      page.removeEventListener('pointerdown', guardPress, { capture: true })
      page.removeEventListener('mousedown', guardPress, { capture: true })
      view.removeEventListener('blur', endChain)
      dock.removeEventListener('keydown', guardHeldKey, { capture: true })
    }
  }, [dockRef])
}

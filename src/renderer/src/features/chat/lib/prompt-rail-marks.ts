import type { PromptRange } from './prompt-rail-geometry'
import type { WheelInput } from './prompt-rail-input'

const CURRENT_ATTRIBUTE = 'aria-current'
const ACTIVE_ATTRIBUTE = 'data-active'
const NEAR_ATTRIBUTE = 'data-near'
const NEAR_REACH = 3
/** `WheelEvent.DOM_DELTA_LINE` and `DOM_DELTA_PAGE`. */
const WHEEL_DELTA_LINE = 1
const WHEEL_DELTA_PAGE = 2
/** What Chromium scrolls for one line of a line-mode wheel. */
const WHEEL_LINE_PX = 40
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const BUBBLE_SELECTOR = '[data-user-message-bubble]'
/** The bubble a marker jumped to lights up, holds, then settles back to its own colour. */
const FLASH_COLOR = 'color-mix(in srgb, var(--color-text-primary) 14%, var(--color-bg-hover))'
const FLASH_HOLD = 0.35
const FLASH_KEYFRAMES: Keyframe[] = [
  { backgroundColor: FLASH_COLOR },
  { backgroundColor: FLASH_COLOR, offset: FLASH_HOLD },
]
const FLASH_TIMING = { duration: 1400, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }

/** The id of the preview a rail with this list id describes its active marker by. */
export function promptRailPreviewId(listId: string) {
  return `${listId}-preview`
}

function holds(range: PromptRange | null, index: number) {
  return range !== null && index >= range.first && index <= range.last
}

/**
 * Moves the in-view mark (`aria-current`) from one range of markers to another, writing only the
 * markers that changed: a scroll shifts the range by one marker on most frames it shifts at all.
 */
export function relight(list: HTMLElement, lit: PromptRange | null, range: PromptRange | null) {
  for (let index = lit?.first ?? 0; index <= (lit?.last ?? -1); index += 1) {
    if (!holds(range, index)) list.children[index]?.removeAttribute(CURRENT_ATTRIBUTE)
  }
  for (let index = range?.first ?? 0; index <= (range?.last ?? -1); index += 1) {
    if (!holds(lit, index)) list.children[index]?.setAttribute(CURRENT_ATTRIBUTE, 'true')
  }
}

/**
 * Marks the marker pointed at (`data-active`) and its three neighbours on each side (`data-near`,
 * their distance from it), which grow toward it. The rail writes the neighbours itself, as the
 * Codex rail does: sibling selectors that find them (`:has(+ [data-active])`) made the browser
 * restyle every marker on each pointer move, 8ms a move on a 1,500-prompt Session.
 */
export function markActive(list: HTMLElement, previous: number | null, next: number | null) {
  for (let offset = -NEAR_REACH; previous !== null && offset <= NEAR_REACH; offset += 1) {
    const marker = list.children[previous + offset]
    marker?.removeAttribute(offset === 0 ? ACTIVE_ATTRIBUTE : NEAR_ATTRIBUTE)
  }
  for (let offset = -NEAR_REACH; next !== null && offset <= NEAR_REACH; offset += 1) {
    const marker = list.children[next + offset]
    if (offset === 0) marker?.setAttribute(ACTIVE_ATTRIBUTE, '')
    else marker?.setAttribute(NEAR_ATTRIBUTE, String(Math.abs(offset)))
  }
}

/** The marker an arrow, Home or End key moves focus to, or `null` for any other key. */
export function markerForKey(key: string, index: number, count: number) {
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1)
  if (key === 'ArrowUp') return Math.max(0, index - 1)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * A wheel's vertical delta in pixels. Most wheels report pixels; one that reports lines or pages
 * (`deltaMode` 1 or 2) would otherwise move the transcript 3px a notch.
 */
export function wheelPixels(wheel: WheelInput, pageHeight: number) {
  if (wheel.deltaMode === WHEEL_DELTA_LINE) return wheel.deltaY * WHEEL_LINE_PX
  return wheel.deltaMode === WHEEL_DELTA_PAGE ? wheel.deltaY * pageHeight : wheel.deltaY
}

/** The app's own Reduced motion setting (`data-motion`), or the system's. */
export function prefersReducedMotion() {
  return (
    document.documentElement.getAttribute('data-motion') === 'reduced' ||
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  )
}

/** Lights the bubble of the prompt in the row found by `rowSelector`. `false` while unmounted. */
export function flashPromptBubble(content: HTMLElement, rowSelector: string) {
  const bubble = content.querySelector(`${rowSelector} ${BUBBLE_SELECTOR}`)
  if (!bubble) return false
  bubble.animate(FLASH_KEYFRAMES, FLASH_TIMING)
  return true
}

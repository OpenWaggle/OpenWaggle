import { splitShortcutSuffix } from './shortcut-display'

/** Scroll sizes are rounded up, so one pixel over is a line that fits. */
const ROUNDING_PX = 1

/** What a tooltip says: the element's name, its shortcut's keys, and a line that explains it. */
export interface TooltipContent {
  /** Null when the element already shows its name in full. */
  readonly name: string | null
  readonly keys: readonly string[]
  /** The element's `aria-description`. */
  readonly detail: string | null
}

function normalized(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

function clipsItsText(element: Element) {
  if (
    element.scrollWidth <= element.clientWidth + ROUNDING_PX &&
    element.scrollHeight <= element.clientHeight + ROUNDING_PX
  ) {
    return false
  }
  return getComputedStyle(element).overflow !== 'visible'
}

/** The element shows this exact text, and none of it is cut off. */
function showsInFull(element: Element, text: string) {
  if (normalized(element.textContent) !== normalized(text)) return false
  // The parent too: an inline element is cut by the truncating line it sits in.
  const boxes = [element, ...element.querySelectorAll('*')]
  if (element.parentElement !== null) boxes.push(element.parentElement)
  return !boxes.some(clipsItsText)
}

/**
 * The tooltip of an element with this `title`, or null when it would say nothing new: a title that
 * repeats text the person can read is there for the widths that cut the text off.
 */
export function tooltipContent(element: Element, title: string | null) {
  const detail = element.getAttribute('aria-description')?.trim() || null
  const text = title?.trim() ?? ''
  const name = text === '' || showsInFull(element, text) ? null : text
  if (name === null) {
    return detail === null ? null : ({ name: null, keys: [], detail } satisfies TooltipContent)
  }
  return { ...splitShortcutSuffix(name), detail } satisfies TooltipContent
}

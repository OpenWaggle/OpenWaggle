/**
 * The keys that scroll with Command or Option held, on macOS: to an end and a page.
 */
const MODIFIED_SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown'])

/** The keys a browser scrolls a box with, while focus is in it. */
const SCROLL_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
])

/** What takes the scroll keys itself: a text field, a select, or editable text. */
const TEXT_ENTRY =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="button"], [type="checkbox"], [type="radio"], [type="submit"], [type="reset"])'

/** What a Space presses rather than scrolls past. */
const PRESSED_BY_SPACE =
  'button, summary, a[href], input, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitem"], [role="option"], [role="tab"]'

/** Where the arrow keys move a choice rather than scroll. */
const MOVED_BY_ARROWS =
  'input[type="radio"], [role="radiogroup"], [role="radio"], [role="listbox"], [role="menu"], [role="menubar"], [role="tablist"], [role="slider"]'

/**
 * Whether `event`, a key pressed with focus inside a scrolling box, scrolls it: a scroll key from a
 * control that does not take it itself. The box never has focus itself, as it holds controls, so a
 * key that scrolls it comes from one of them.
 */
export function keyScrolls(event: KeyboardEvent) {
  if (!SCROLL_KEYS.has(event.key) || event.ctrlKey) return false
  if ((event.altKey || event.metaKey) && !MODIFIED_SCROLL_KEYS.has(event.key)) return false
  const target = event.target
  if (!(target instanceof Element) || target.closest(TEXT_ENTRY)) return false
  if (event.key === ' ') return !target.closest(PRESSED_BY_SPACE)
  if (event.key.startsWith('Arrow')) return !target.closest(MOVED_BY_ARROWS)
  return true
}

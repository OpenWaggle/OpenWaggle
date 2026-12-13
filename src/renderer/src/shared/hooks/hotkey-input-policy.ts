/**
 * The keyboard rules OpenWaggle's hotkeys follow, kept in OpenWaggle so a TanStack Hotkeys upgrade
 * cannot move them.
 *
 * TanStack Hotkeys 0.10 skipped a hotkey only while focus was in a text field. From 0.13 it also
 * skips Enter and Space on buttons and links and the navigation keys inside ARIA widgets (menus,
 * trees, listboxes, grids, tabs), and from 0.19 it treats read-only and checkbox-like inputs as
 * controls rather than text fields. `useStableHotkey` registers with `ignoreInputs: false` and
 * applies this rule itself, so a hotkey fires wherever it fired before.
 */

/**
 * A field that takes typing: every `<input>` except the button types (read-only and checkbox
 * inputs count, as they did), `<textarea>`, `<select>`, and contenteditable content.
 */
function isTextEntryElement(element: EventTarget | null) {
  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase()
    return type !== 'button' && type !== 'submit' && type !== 'reset'
  }
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true
  return element instanceof HTMLElement && element.isContentEditable
}

/**
 * Whether a document hotkey that ignores inputs skips this key press: the focused element, an
 * element on the event's path (shadow DOM included), or the event target takes typing.
 */
export function isTextEntryKeyEvent(event: KeyboardEvent) {
  if (isTextEntryElement(document.activeElement)) return true
  if (event.composedPath().some(isTextEntryElement)) return true
  return isTextEntryElement(event.target)
}

/** Keys that grow or shrink a selection from the keyboard. */
const SELECTION_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/**
 * Whether a mouse or key release ends a selection the transcript offers its actions for: the left
 * button, a selection key with Shift, or select-all. A right click that selects a word does not.
 */
export function endsSelection(event: Event) {
  if (event instanceof MouseEvent) return event.button === 0
  if (!(event instanceof KeyboardEvent)) return false
  const selectsAll = event.key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey)
  return (event.shiftKey && SELECTION_KEYS.has(event.key)) || selectsAll
}

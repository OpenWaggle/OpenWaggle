import { $getRoot, type LexicalEditor } from 'lexical'

let cancelWaitingFocus: (() => void) | null = null

function isEditableNow(root: HTMLElement) {
  return root.getAttribute('contenteditable') === 'true'
}

/**
 * Lexical's `focus()` only places its selection, and in Chromium placing a selection inside the
 * input does not move focus off the button that has it, so the root takes focus itself. Focusing
 * the root puts the caret at its start, so the caret goes to the end after it. A root that cannot
 * take focus, behind an open modal dialog, gets no selection either.
 */
function focusAtEnd(editor: LexicalEditor, root: HTMLElement) {
  if (!root.contains(document.activeElement)) root.focus({ preventScroll: true })
  if (!root.contains(document.activeElement)) return
  editor.update(() => $getRoot().selectEnd(), { discrete: true })
}

/**
 * Focuses the composer's input with the caret at the end of its text. A read-only
 * Lexical editor places no selection, and the input stays read-only until React renders it
 * editable again after the change that ends the wait, so the focus waits for the input's
 * `contenteditable` to turn true. It is dropped when `stillWanted` says no, when focus has moved
 * somewhere else in the meantime, or when a later request replaces it.
 */
export function focusComposerInput(editor: LexicalEditor, stillWanted: () => boolean) {
  cancelWaitingFocus?.()
  cancelWaitingFocus = null
  const root = editor.getRootElement()
  if (root === null) return
  if (isEditableNow(root)) {
    focusAtEnd(editor, root)
    return
  }
  const focusedAtRequest = document.activeElement
  const observer = new MutationObserver(() => {
    if (!isEditableNow(root)) return
    observer.disconnect()
    cancelWaitingFocus = null
    const active = document.activeElement
    const untouched = active === focusedAtRequest || active === null || active === document.body
    if (untouched && stillWanted()) focusAtEnd(editor, root)
  })
  observer.observe(root, { attributes: true, attributeFilter: ['contenteditable'] })
  cancelWaitingFocus = () => observer.disconnect()
}

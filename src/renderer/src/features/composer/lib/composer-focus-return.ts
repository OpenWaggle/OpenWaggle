import { useComposerStore } from '../state/composer-store'
import { focusComposerInput } from './focus-composer-input'

/**
 * Remembers where focus is as an attachment starts preparing, and returns what to call once it is
 * in the draft: the caret goes back to the composer so the person can keep writing. That holds
 * wherever focus was when it started (the + menu, a quote's toolbar, the terminal a selection came
 * from), because adding the attachment is the person's step toward the message. Focus that is
 * already in the composer stays where it is, caret included. Focus the person moved somewhere else
 * while the attachment was prepared stays there too.
 */
export function captureComposerFocusReturn() {
  const editor = useComposerStore.getState().lexicalEditor
  // No composer is mounted, so there is no caret to return; one mounted later is another draft's.
  if (editor === null) return () => undefined
  const focusedAtStart = document.activeElement
  const draftContextKey = useComposerStore.getState().activeDraftContextKey
  // Also asked again when a read-only composer turns editable later: by then it may show another
  // draft, or another editor.
  const sameDraft = () => {
    const composer = useComposerStore.getState()
    return composer.lexicalEditor === editor && composer.activeDraftContextKey === draftContextKey
  }
  return () => {
    const root = editor.getRootElement()
    if (root === null || !sameDraft()) return
    const active = document.activeElement
    if (root.contains(active)) return
    const untouched = active === focusedAtStart || active === null || active === document.body
    if (untouched) focusComposerInput(editor, sameDraft)
  }
}

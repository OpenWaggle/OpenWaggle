import type { SessionId } from '@shared/types/brand'
import { buildPendingSessionDraftContextKey, setEditorText } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'

/**
 * Keeps the plain composer store and Lexical editor in sync when workflows switch
 * draft contexts outside the editor component itself.
 */
export function setComposerTextValue(text: string) {
  const composer = useComposerStore.getState()
  composer.setInput(text)
  if (composer.lexicalEditor) {
    setEditorText(composer.lexicalEditor, text)
  }
}

/**
 * Puts `text` in the composer of a Session that is about to open and has no workspace yet, as a
 * fork's drafted message: its first draft is the Session's pending draft. A branch key written
 * here was never read: the fork's message never reached the composer.
 */
export function startSessionDraftText(sessionId: SessionId, text: string) {
  const appliedDraft = useComposerStore
    .getState()
    .switchScopedDraftContext(buildPendingSessionDraftContextKey(sessionId), {
      input: text,
      attachments: [],
    })
  setComposerTextValue(appliedDraft.input)
}

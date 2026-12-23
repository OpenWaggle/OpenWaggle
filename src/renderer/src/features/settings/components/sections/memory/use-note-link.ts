import { match } from '@diegogbrisa/ts-match'
import type {
  MemoryNoteLinkResult,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import { useState } from 'react'
import { applyChangedSettings } from '@/features/settings/state/settings-change-sync'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/** The one-time question before a note's link opens in another app (Q53). */
export interface NoteLinkQuestion {
  readonly note: MemoryNoteView
  readonly extensionName: string
  readonly scheme: string
}

const NOT_OPENED = 'The note could not be opened.'

/**
 * "Open where it is kept" (Q53): the page names the note, the Session Host decides, and the window
 * opens the link. A link with a scheme the note's extension declares asks once first; Allow is
 * remembered for that extension and scheme, Cancel opens and remembers nothing.
 */
export function useNoteLink(scope: MemoryNotesScope, onMessage: (message: string | null) => void) {
  const [question, setQuestion] = useState<NoteLinkQuestion | null>(null)
  const [opening, setOpening] = useState(false)

  function settle(note: MemoryNoteView, result: MemoryNoteLinkResult) {
    match(result)
      .with({ kind: 'needs-approval' }, ({ extensionName, scheme }) =>
        setQuestion({ note, extensionName, scheme }),
      )
      .with({ kind: 'refused' }, ({ message }) => {
        setQuestion(null)
        onMessage(message)
      })
      .with({ kind: 'opened' }, ({ allowed }) => {
        setQuestion(null)
        // The Host saved the Allow: read Settings again so the extension's details show it.
        if (allowed === true) void applyChangedSettings()
      })
      .exhaustive()
  }

  async function request(note: MemoryNoteView, allowScheme: boolean) {
    onMessage(null)
    setOpening(true)
    try {
      const result = await api.openMemoryNoteLink({
        scope,
        noteId: note.id,
        ...(allowScheme ? { allowScheme: true } : {}),
      })
      settle(note, result)
    } catch (cause) {
      setQuestion(null)
      onMessage(ipcFailureMessage(cause, NOT_OPENED))
    } finally {
      setOpening(false)
    }
  }

  return {
    question,
    opening,
    open: (note: MemoryNoteView) => void request(note, false),
    allow: () => {
      if (question !== null) void request(question.note, true)
    },
    cancel: () => setQuestion(null),
  }
}

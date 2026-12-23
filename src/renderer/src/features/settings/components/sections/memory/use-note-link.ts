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
  readonly extensionId: string
  readonly extensionName: string
  readonly scheme: string
  /** The Host's token for this question; Allow sends it back. */
  readonly approvalToken: string
}

const NOT_OPENED = 'The note could not be opened.'

/**
 * "Open where it is kept" (Q53): the page names the note, the Session Host decides, and the window
 * opens the link. A link with a scheme the note's extension declares asks once first; Allow sends
 * back the Host's token for that question and is remembered for that extension and scheme, Cancel
 * opens and remembers nothing. After an Allow, Settings are read again whatever the open did: the
 * Host saved the Allow before the window tried to open the link, which can still fail.
 */
export function useNoteLink(scope: MemoryNotesScope, onMessage: (message: string | null) => void) {
  const [question, setQuestion] = useState<NoteLinkQuestion | null>(null)
  const [opening, setOpening] = useState(false)

  function settle(note: MemoryNoteView, result: MemoryNoteLinkResult) {
    match(result)
      .with({ kind: 'needs-approval' }, ({ extensionId, extensionName, scheme, approvalToken }) =>
        setQuestion({ note, extensionId, extensionName, scheme, approvalToken }),
      )
      .with({ kind: 'refused' }, ({ message }) => {
        setQuestion(null)
        onMessage(message)
      })
      .with({ kind: 'opened' }, () => setQuestion(null))
      .exhaustive()
  }

  async function request(note: MemoryNoteView, approvalToken: string | null) {
    onMessage(null)
    setOpening(true)
    try {
      const result = await api.openMemoryNoteLink({
        scope,
        noteId: note.id,
        ...(approvalToken === null ? {} : { approvalToken }),
      })
      settle(note, result)
    } catch (cause) {
      setQuestion(null)
      onMessage(ipcFailureMessage(cause, NOT_OPENED))
    } finally {
      setOpening(false)
      // The extension's details list the Allows from Settings.
      if (approvalToken !== null) void applyChangedSettings()
    }
  }

  return {
    question,
    opening,
    open: (note: MemoryNoteView) => void request(note, null),
    allow: () => {
      if (question !== null) void request(question.note, question.approvalToken)
    },
    cancel: () => setQuestion(null),
  }
}

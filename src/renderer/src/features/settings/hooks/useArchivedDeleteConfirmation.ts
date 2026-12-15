import type { SessionSavedNote } from '@shared/types/memory'
import { useState } from 'react'
import type { DeletedSessionsSubject } from '@/features/sessions/lib'
import { api } from '@/shared/lib/ipc'

/** The question a delete asks: its title and what it does. */
export interface ArchivedDeleteQuestion {
  readonly message: string
  readonly detail: string
}

/** What the person chose besides deleting the sessions, or null when they cancelled. */
export type ArchivedDeleteChoice = { readonly deleteSavedNotes: boolean } | null

/** The question the app's own dialog asks while it is open. */
export interface PendingArchivedDelete extends ArchivedDeleteQuestion {
  readonly notes: readonly SessionSavedNote[]
  readonly subject: DeletedSessionsSubject
  readonly settle: (choice: ArchivedDeleteChoice) => void
}

/**
 * Asks before Settings > Archived items deletes sessions. Sessions that saved no notes get the
 * native confirmation, as before; ones that did get the app's own dialog, which lists the notes
 * and offers to delete them too, off by default (#622 decision 9). One choice covers every
 * selected session: deleting several sessions' notes one by one would ask a question per session.
 */
export function useArchivedDeleteConfirmation() {
  const [pending, setPending] = useState<PendingArchivedDelete | null>(null)

  const ask = async (
    question: ArchivedDeleteQuestion,
    notes: readonly SessionSavedNote[],
    subject: DeletedSessionsSubject,
  ) => {
    if (notes.length === 0) {
      const confirmed = await api.showConfirm(question.message, question.detail)
      const choice: ArchivedDeleteChoice = confirmed ? { deleteSavedNotes: false } : null
      return choice
    }
    return new Promise<ArchivedDeleteChoice>((resolve) => {
      setPending({
        ...question,
        notes,
        subject,
        settle: (choice) => {
          setPending(null)
          resolve(choice)
        },
      })
    })
  }

  return { ask, pending }
}

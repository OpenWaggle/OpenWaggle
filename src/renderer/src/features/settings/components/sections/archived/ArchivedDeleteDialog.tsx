import { useId, useState } from 'react'
import { SavedNotesDeleteOption } from '@/features/sessions/components'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import type { PendingArchivedDelete } from '../../../hooks/useArchivedDeleteConfirmation'

/**
 * Confirms deleting archived sessions that saved notes: what the delete does, and the option to
 * delete their notes too, off by default (#622 decision 9).
 */
export function ArchivedDeleteDialog({ pending }: { readonly pending: PendingArchivedDelete }) {
  const headingId = useId()
  const [deleteSavedNotes, setDeleteSavedNotes] = useState(false)

  return (
    <ModalDialog labelledBy={headingId} onClose={() => pending.settle(null)} className="max-w-95">
      <div className="flex flex-col gap-3 p-5">
        <div className="flex flex-col gap-1.5">
          <h2 id={headingId} className="text-sm font-semibold break-words text-text-primary">
            {pending.message}
          </h2>
          <p className="text-xs leading-5 text-text-secondary">{pending.detail}</p>
        </div>
        <SavedNotesDeleteOption
          notes={pending.notes}
          subject={pending.subject}
          checked={deleteSavedNotes}
          onCheckedChange={setDeleteSavedNotes}
        />
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" onClick={() => pending.settle(null)}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={() => pending.settle({ deleteSavedNotes })}>
            Delete
          </Button>
        </div>
      </div>
    </ModalDialog>
  )
}

import type { SessionId } from '@shared/types/brand'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { SavedNotesDeleteOption } from '@/features/sessions/components'
import { chatFolderFate, movedChatFolderFate, searchForgetsSentence } from '@/features/sessions/lib'
import { sessionSavedNotesQueryOptions } from '@/queries/session-saved-notes'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { RowMenuDialogPortal } from './RowMenuDialogPortal'

function chatFolderContentsQueryOptions(sessionId: SessionId, enabled: boolean) {
  return queryOptions({
    queryKey: ['chat-folder-contents', String(sessionId)],
    queryFn: () => api.getChatFolderContents(sessionId),
    enabled,
    // Always counted fresh: the dialog is only as good as the folder is now.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

/**
 * Which Session the dialog deletes: a Chat, a Session moved out of Chats that still owns its Chat
 * folder (ADR 0076), or any other Session, which gets this dialog only for the notes it saved.
 */
export type SessionDeleteDialogKind = 'chat' | 'moved-to-project' | 'session'

/** What the person chose besides deleting the Session. */
export interface SessionDeleteChoice {
  readonly deleteSavedNotes: boolean
}

interface SessionDeleteDialogProps {
  readonly sessionId: SessionId
  readonly title: string
  readonly kind: SessionDeleteDialogKind
  /** Deleting a Session deletes every Worker under it, so the dialog says so. */
  readonly directWorkerCount: number
  readonly onCancel: () => void
  readonly onDelete: (choice: SessionDeleteChoice) => void
}

function useDeletedSessionFate(sessionId: SessionId, kind: SessionDeleteDialogKind) {
  const folder = useQuery(chatFolderContentsQueryOptions(sessionId, kind !== 'session'))
  // A count that failed says what happens without one.
  const counted = folder.isSuccess ? folder.data : undefined
  if (kind === 'chat') return `The chat is deleted. ${chatFolderFate(counted)}`
  if (kind === 'moved-to-project') {
    return `The session is deleted. ${movedChatFolderFate(counted ?? undefined)}`
  }
  return 'The session is deleted. This cannot be undone.'
}

/**
 * Confirms deleting a Session from a row's menu. A Chat's folder moves to the Trash with the
 * files in it, which the dialog counts while it is open, as does the folder a Session moved out of
 * Chats still owns (ADR 0076). The notes the Session saved stay unless the person ticks the box
 * to delete them too, and the agent no longer finds the Session in searches (#622 decisions 9 and
 * 20). It opens from a row's menu, so it renders outside the row (`RowMenuDialogPortal`).
 */
export function SessionDeleteDialog({
  sessionId,
  title,
  kind,
  directWorkerCount,
  onCancel,
  onDelete,
}: SessionDeleteDialogProps) {
  const headingId = useId()
  const fate = useDeletedSessionFate(sessionId, kind)
  const savedNotes = useQuery(sessionSavedNotesQueryOptions([sessionId]))
  const [deleteSavedNotes, setDeleteSavedNotes] = useState(false)
  const notes = savedNotes.data ?? []
  const subject = kind === 'chat' ? 'chat' : 'session'
  const workers = directWorkerCount > 0 ? ' Every Worker under it is deleted with it.' : ''

  return (
    <RowMenuDialogPortal>
      <ModalDialog labelledBy={headingId} onClose={onCancel} className="max-w-95">
        <div className="flex flex-col gap-3 p-5">
          <div className="flex flex-col gap-1.5">
            <h2 id={headingId} className="text-sm font-semibold break-words text-text-primary">
              {`Delete “${title}”?`}
            </h2>
            <p className="text-xs leading-5 text-text-secondary">
              {`${fate}${workers} ${searchForgetsSentence(subject)}`}
            </p>
          </div>
          {notes.length > 0 ? (
            <SavedNotesDeleteOption
              notes={notes}
              subject={subject}
              checked={deleteSavedNotes}
              onCheckedChange={setDeleteSavedNotes}
            />
          ) : null}
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => onDelete({ deleteSavedNotes: deleteSavedNotes && notes.length > 0 })}
            >
              Delete
            </Button>
          </div>
        </div>
      </ModalDialog>
    </RowMenuDialogPortal>
  )
}

import type { SessionId } from '@shared/types/brand'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { chatFolderFate, movedChatFolderFate } from '@/features/sessions/lib'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { RowMenuDialogPortal } from './RowMenuDialogPortal'

function chatFolderContentsQueryOptions(sessionId: SessionId) {
  return queryOptions({
    queryKey: ['chat-folder-contents', String(sessionId)],
    queryFn: () => api.getChatFolderContents(sessionId),
    // Always counted fresh: the dialog is only as good as the folder is now.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

interface ChatDeleteDialogProps {
  readonly sessionId: SessionId
  readonly title: string
  /** Deleting a Session deletes every Worker under it, so the dialog says so. */
  readonly directWorkerCount: number
  /**
   * A Session moved out of Chats to a project: it still owns its Chat folder, which delete moves
   * to the Trash, but it is a project Session now, so the dialog names the folder.
   */
  readonly movedToProject?: boolean
  readonly onCancel: () => void
  readonly onDelete: () => void
}

/**
 * Confirms deleting a Chat, or a Session moved out of Chats (ADR 0076): the Session goes, and the
 * Chat folder it owns moves to the Trash with the files in it, which the dialog counts while it is
 * open. It opens from a row's menu, so it renders outside the row (`RowMenuDialogPortal`).
 */
export function ChatDeleteDialog({
  sessionId,
  title,
  directWorkerCount,
  movedToProject = false,
  onCancel,
  onDelete,
}: ChatDeleteDialogProps) {
  const headingId = useId()
  const folder = useQuery(chatFolderContentsQueryOptions(sessionId))
  // A count that failed says what happens without one.
  const counted = folder.isSuccess ? folder.data : undefined
  const fate = movedToProject
    ? `The session is deleted. ${movedChatFolderFate(counted ?? undefined)}`
    : `The chat is deleted. ${chatFolderFate(counted)}`
  const workers = directWorkerCount > 0 ? ' Every Worker under it is deleted with it.' : ''

  return (
    <RowMenuDialogPortal>
      <ModalDialog labelledBy={headingId} onClose={onCancel} className="max-w-95">
        <div className="p-5">
          <h2 id={headingId} className="text-sm font-semibold break-words text-text-primary">
            {`Delete “${title}”?`}
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-text-secondary">{`${fate}${workers}`}</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={onDelete}>
              Delete
            </Button>
          </div>
        </div>
      </ModalDialog>
    </RowMenuDialogPortal>
  )
}

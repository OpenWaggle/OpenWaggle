import type { SessionId } from '@shared/types/brand'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { chatFolderFate } from '@/features/sessions/lib'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'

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
  readonly onCancel: () => void
  readonly onDelete: () => void
}

/**
 * Confirms deleting a Chat (ADR 0075): the Chat goes, and its folder moves to the Trash with the
 * files in it, which the dialog counts while it is open.
 */
export function ChatDeleteDialog({
  sessionId,
  title,
  directWorkerCount,
  onCancel,
  onDelete,
}: ChatDeleteDialogProps) {
  const headingId = useId()
  const folder = useQuery(chatFolderContentsQueryOptions(sessionId))
  // A count that failed says what happens without one.
  const fate = chatFolderFate(folder.isSuccess ? folder.data : undefined)
  const workers = directWorkerCount > 0 ? ' Every Worker under it is deleted with it.' : ''

  return (
    <ModalDialog labelledBy={headingId} onClose={onCancel} className="max-w-95">
      <div className="p-5">
        <h2 id={headingId} className="text-sm font-semibold break-words text-text-primary">
          {`Delete “${title}”?`}
        </h2>
        <p className="mt-1.5 text-xs leading-5 text-text-secondary">
          {`The chat is deleted. ${fate}${workers}`}
        </p>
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
  )
}

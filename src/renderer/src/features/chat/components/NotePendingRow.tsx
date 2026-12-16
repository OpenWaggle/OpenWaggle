import { cn } from '@/shared/lib/cn'
import { useToolRowSessionId } from '../hooks/ToolRowSessionContext'
import { useNoteApprovalWaiting } from '../hooks/useNoteApprovalWaiting'
import { pendingNoteChange, pendingNoteLabel } from '../lib/note-tool-view'
import { parseToolArgs } from '../lib/tool-args'
import { MemoryIcon } from './MemoryIcon'

/**
 * A `save_note` call still running (#622): "Saving a note…", and "Saving a note · waiting for you"
 * while its approval card waits on the user. The card says what the note is; the row only that the
 * agent is on it, and once the call has a result it becomes the saved, declined or failed row.
 */
export function NotePendingRow({ args }: { readonly args: string }) {
  const sessionId = useToolRowSessionId()
  const parsed = parseToolArgs(args)
  const waiting = useNoteApprovalWaiting(sessionId, pendingNoteChange(parsed))
  return (
    <div
      data-note-change="pending"
      data-note-waiting={waiting ? '' : undefined}
      className="flex min-h-6 items-center gap-2 py-0.5 text-sm text-text-muted"
    >
      <MemoryIcon badge="waiting" className="size-3.5 shrink-0 text-text-muted" />
      <span
        role="status"
        className={cn(
          'min-w-0 flex-1 truncate',
          waiting ? 'text-text-secondary' : 'activity-shimmer',
        )}
      >
        {pendingNoteLabel(parsed, waiting)}
      </span>
    </div>
  )
}

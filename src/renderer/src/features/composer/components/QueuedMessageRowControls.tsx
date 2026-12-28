import { ArrowUp, Pencil, Send, Trash2 } from 'lucide-react'
import type { SessionFollowUpQueueItem } from '@/features/chat/hooks'
import { Button } from '@/shared/ui/Button'
import type { QueuedMessageRowActions, QueuedMessageRowEditState } from './queued-message-row-types'

interface QueuedMessageRowControlsProps {
  readonly item: SessionFollowUpQueueItem
  readonly label: string
  readonly isStreaming: boolean
  readonly isAdopting: boolean
  /** "Send as me" delivers this message at once: it is next and nothing is running. */
  readonly sendsNow: boolean
  readonly edit: QueuedMessageRowEditState
  readonly actions: QueuedMessageRowActions
}

/**
 * A queued row's actions. Unavailable actions stay focusable (`aria-disabled`) so keyboard focus
 * is not dropped when a row changes state under it.
 */
export function QueuedMessageRowControls({
  item,
  label,
  isStreaming,
  isAdopting,
  sendsNow,
  edit,
  actions,
}: QueuedMessageRowControlsProps) {
  const held = item.editHold !== undefined
  const attention = item.deliveryState === 'needs_attention'
  const editUnavailable = !edit.canBegin || held
  // Withdrawing while the Host is opening, saving, or cancelling this edit would race it.
  const dismissUnavailable = edit.phase !== null && edit.phase !== 'editing'

  return (
    // A coarse pointer makes each control a whole touch target, 40px, rather than widening the gaps.
    // They wrap where they do not fit side by side: Steer, Send as me, Edit and Dismiss are 269px
    // with touch, wider than a paused row on a 320px phone page, which clipped Dismiss.
    <div className="ml-auto flex flex-wrap items-center justify-end gap-1 pointer-coarse:gap-2">
      {/* The Host refuses to promote a message while it is being edited. */}
      {isStreaming && !held ? (
        <Button
          variant="unstyled"
          type="button"
          onClick={() => actions.onSteer(item.id)}
          disabled={attention}
          title={attention ? 'Send this message as you before steering it.' : undefined}
          className="flex items-center gap-1 rounded-md bg-accent-fill/8 px-2 py-1 pointer-coarse:min-h-touch"
        >
          <ArrowUp className="size-3 text-accent" />
          <span className="text-xs font-semibold text-accent">Steer</span>
        </Button>
      ) : null}
      {attention ? (
        <Button
          variant="unstyled"
          type="button"
          onClick={() => {
            if (!isAdopting) actions.onAdopt(item.id)
          }}
          aria-disabled={isAdopting}
          aria-label={`Send as me: ${label}`}
          title={
            sendsNow
              ? 'Send this message now under your own access. It keeps showing who queued it.'
              : 'Send this message in its turn under your own access. It keeps showing who queued it.'
          }
          className="flex items-center gap-1 rounded-md bg-accent-fill/8 px-2 py-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 pointer-coarse:min-h-touch"
        >
          <Send className="size-3 text-accent" />
          {/* One line: it wrapped to "Send / as me" on a 320px phone page with touch. */}
          <span className="text-xs font-semibold whitespace-nowrap text-accent">Send as me</span>
        </Button>
      ) : null}
      {item.editable ? (
        <Button
          variant="ghost"
          size="icon-xs"
          radius="md"
          type="button"
          // Still clickable when unavailable, so the user hears why (begin explains it).
          onClick={() => actions.onEdit(item.id)}
          aria-disabled={editUnavailable}
          aria-label={`Edit queued message: ${label}`}
          title={held ? 'This message is being edited' : 'Edit'}
          className="justify-center aria-disabled:cursor-not-allowed aria-disabled:opacity-50 pointer-coarse:size-touch"
        >
          <Pencil className="size-3" />
        </Button>
      ) : null}
      <Button
        variant="unstyled"
        type="button"
        onClick={() => {
          if (!dismissUnavailable) actions.onDismiss(item.id)
        }}
        aria-disabled={dismissUnavailable}
        // Named for its message, as Edit is: its tooltip alone was its name.
        aria-label={`Dismiss queued message: ${label}`}
        data-focus-kind="dismiss"
        className="rounded-md px-1.5 py-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 pointer-coarse:flex pointer-coarse:size-touch pointer-coarse:items-center pointer-coarse:justify-center"
        title="Dismiss"
      >
        <Trash2 className="size-3 text-text-muted hover:text-text-primary" />
      </Button>
    </div>
  )
}

import { Pencil } from 'lucide-react'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { ComposerQueuedEditMode } from '../hooks/useComposerQueuedEditMode'
import type { QueuedMessageEdit } from '../state/queued-message-edit-store'

interface QueuedMessageEditBarProps {
  readonly edit: QueuedMessageEdit
  /** A first Escape on a changed edit: say that a second one discards the changes. */
  readonly escapeArmed: boolean
  readonly onCancel: () => void
  /** In the composer's toolbar, a short chat's (`ComposerToolbar`), rather than above the text. */
  readonly inToolbar?: boolean
}

/** One line in a small chat: the keyboard hint is read out rather than shown, until it warns. */
// With a coarse pointer the bar is at least 44px tall: Cancel's 40px hit area reached 3px above
// the composer, over the bottom of the queue's line with its toggle.
const ABOVE_TEXT_CLASS =
  'flex items-center gap-1.5 border-b border-border px-4 py-1.5 chat-small:py-1 chat-short:py-0 pointer-coarse:min-h-touch-bar'

const PHASE_COPY = {
  beginning: 'Opening queued message…',
  editing: 'Editing queued message',
  saving: 'Saving queued message…',
  cancelling: 'Cancelling edit…',
} as const satisfies Record<QueuedMessageEdit['phase'], string>

/**
 * Edit-mode marker above the composer input. The queue waits at this message until the edit is
 * saved or cancelled, so the way out is always on screen. Escape in the input cancels too. In a
 * short chat it is part of the toolbar's first row instead: a row of its own above the text left
 * the docked cards no room.
 */
export function QueuedMessageEditBar({
  edit,
  escapeArmed,
  onCancel,
  inToolbar = false,
}: QueuedMessageEditBarProps) {
  const busy = edit.phase !== 'editing'
  return (
    <div
      // Above the text area with a coarse pointer, so Cancel's hit area, which reaches past the
      // bar, is not under it.
      // In the toolbar it is never narrower than its icon and Cancel: the status alone shrinks
      // (`contain-inline-size` keeps its text out of the bar's minimum), and the toolbar wraps.
      className={cn(
        inToolbar ? 'flex min-w-min flex-1 items-center gap-1.5' : ABOVE_TEXT_CLASS,
        'pointer-coarse:relative pointer-coarse:z-10',
      )}
      data-qa="queued-message-edit-bar"
    >
      <Pencil aria-hidden="true" className="size-3 shrink-0 text-accent" />
      <span
        role="status"
        className={cn(
          'min-w-0 flex-1 text-xs font-semibold text-text-secondary chat-small:truncate',
          inToolbar && 'contain-inline-size',
        )}
      >
        {PHASE_COPY[edit.phase]}
      </span>
      <span
        aria-live="polite"
        className={cn(
          'text-xs text-text-tertiary',
          escapeArmed ? 'chat-small:min-w-0 chat-small:truncate' : 'chat-small:sr-only',
        )}
      >
        {escapeArmed ? 'Press Esc again to discard your changes' : 'Enter to save · Esc to cancel'}
      </span>
      {/* aria-disabled, not disabled: focus stays on the button while the Host answers. */}
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={() => {
          if (!busy) onCancel()
        }}
        aria-disabled={busy}
        aria-label="Cancel editing queued message"
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      >
        Cancel
      </Button>
    </div>
  )
}

/**
 * The edit belongs to another draft of this Session (another branch or message), so this one is
 * an ordinary composer. The queue still waits on the edit, so say so and offer the way out.
 */
export function QueuedMessageEditElsewhereNote({ onCancel }: { readonly onCancel: () => void }) {
  return (
    <div
      className="flex items-center gap-1.5 border-b border-border px-4 py-1.5 pointer-coarse:min-h-touch-bar"
      data-qa="queued-message-edit-elsewhere"
    >
      <Pencil aria-hidden="true" className="size-3 shrink-0 text-info" />
      <span role="status" className="flex-1 text-xs text-text-secondary">
        A queued message is being edited in another branch. Go back to that branch to finish it.
      </span>
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={onCancel}
        aria-label="Cancel editing queued message"
      >
        Cancel edit
      </Button>
    </div>
  )
}

/** Whichever edit notice the composer needs: edit mode here, or an edit in another branch. */
export function QueuedMessageEditNotices({ mode }: { readonly mode: ComposerQueuedEditMode }) {
  if (mode.here) {
    return (
      <QueuedMessageEditBar
        edit={mode.here}
        escapeArmed={mode.escapeArmed}
        onCancel={mode.cancel}
      />
    )
  }
  return mode.elsewhere ? <QueuedMessageEditElsewhereNote onCancel={mode.cancel} /> : null
}

/**
 * Where a queued-message edit's notices show: above the text, or in a short chat the edit's bar in
 * the toolbar's first row, as `inToolbar`.
 */
export function useQueuedMessageEditBars(mode: ComposerQueuedEditMode) {
  const here = useChatSurfaceSize().short ? mode.here : null
  return {
    aboveText: here ? null : <QueuedMessageEditNotices mode={mode} />,
    inToolbar: here ? (
      <QueuedMessageEditBar
        edit={here}
        escapeArmed={mode.escapeArmed}
        inToolbar
        onCancel={mode.cancel}
      />
    ) : null,
  }
}

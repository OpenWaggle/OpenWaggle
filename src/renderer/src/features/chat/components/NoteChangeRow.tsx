import type { NoteChange, NoteChangeState } from '@shared/types/memory'
import { BrainOff, Undo2 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useToolRowSessionId } from '../hooks/ToolRowSessionContext'
import { useFirstSaveExplanation } from '../hooks/useFirstSaveExplanation'
import { useNoteChange } from '../hooks/useNoteChange'
import {
  type DeclinedNoteChange,
  declinedNoteHeading,
  noteChangeHeading,
  noteChangeSummary,
  noteChangeTags,
} from '../lib/note-tool-view'
import { FirstSaveExplanation } from './FirstSaveExplanation'
import { MemoryIcon } from './MemoryIcon'

function isCorrection(change: NoteChange) {
  return change.kind === 'saved' && (change.replaced?.length ?? 0) > 0
}

const ICON_CLASS = 'size-3.5 shrink-0 text-text-muted'

/**
 * The row's icon: the brain with a plus for a save, a pencil for a correction, crossed out for a
 * removal, and Undo once undone. A replaced row keeps its pencil, faded as its text is; a row whose
 * notes changed since is the plain brain.
 */
function ChangeIcon({
  change,
  state,
}: {
  readonly change: NoteChange
  readonly state: NoteChangeState | null
}) {
  if (state === 'undone') return <Undo2 aria-hidden="true" className={ICON_CLASS} />
  if (state === 'replaced') {
    return <MemoryIcon badge="updated" className={cn(ICON_CLASS, 'opacity-70')} />
  }
  if (state === 'changed') return <MemoryIcon className={ICON_CLASS} />
  if (change.kind === 'removed') return <BrainOff aria-hidden="true" className={ICON_CLASS} />
  return <MemoryIcon badge={isCorrection(change) ? 'updated' : 'saved'} className={ICON_CLASS} />
}

/** What the row says once undone: the note is gone, the correction undone, the notes back. */
function undoneLabel(change: NoteChange) {
  if (change.kind === 'removed') return 'Brought back'
  return isCorrection(change) ? 'Undone' : 'Removed'
}

function untilLabel(change: NoteChange) {
  if (change.kind !== 'saved' || change.expiresAt === undefined) return null
  return `until ${new Date(change.expiresAt).toLocaleDateString()}`
}

function ChangeAction({
  change,
  state,
  pending,
  label,
  onRevert,
}: {
  readonly change: NoteChange
  readonly state: NoteChangeState | null
  readonly pending: boolean
  readonly label: string
  readonly onRevert: (action: 'undo' | 'restore') => void
}) {
  if (state === 'applied') {
    return (
      <Button
        variant="ghost"
        size="xs"
        disabled={pending}
        leftIcon={<Undo2 aria-hidden="true" className="size-3" />}
        aria-label={`Undo: ${label}`}
        onClick={() => onRevert('undo')}
      >
        Undo
      </Button>
    )
  }
  if (state === 'undone') {
    return (
      <span className="flex shrink-0 items-center gap-1">
        <span className="text-xs text-text-muted">{undoneLabel(change)}</span>
        <Button
          variant="ghost"
          size="xs"
          disabled={pending}
          aria-label={`${change.kind === 'removed' ? 'Remove again' : 'Restore'}: ${label}`}
          onClick={() => onRevert('restore')}
        >
          {change.kind === 'removed' ? 'Remove again' : 'Restore'}
        </Button>
      </span>
    )
  }
  if (state === 'replaced') {
    return (
      <span
        className="shrink-0 text-xs text-text-muted"
        title="A later correction replaced this note, in this Session or another."
      >
        Replaced
      </span>
    )
  }
  if (state === 'changed') {
    return (
      <span
        className="shrink-0 text-xs text-text-muted"
        title="These notes changed since, in another Session or on the Memory page."
      >
        Changed since
      </span>
    )
  }
  return null
}

/**
 * A `save_note` row (#622 decision 20): "Saved to Personal notes · <text>", "Updated in Personal
 * notes · old → new" or "Removed from Personal notes · …", from what the write recorded, with Undo
 * and then Restore. Its state comes from the Host's notes, so it holds after a reload, and a row
 * whose notes changed elsewhere offers neither.
 */
export function NoteChangeRow({
  toolCallId,
  change,
}: {
  readonly toolCallId: string
  readonly change: NoteChange
}) {
  const sessionId = useToolRowSessionId()
  const { state, pending, message, revert } = useNoteChange(sessionId, toolCallId, change)
  const explanation = useFirstSaveExplanation(
    toolCallId,
    change.kind === 'saved' && !isCorrection(change),
  )
  const undone = state === 'undone' || state === 'replaced'
  const heading = noteChangeHeading(change)
  const { before, after } = noteChangeSummary(change)
  const tags = [untilLabel(change), ...noteChangeTags(change)].filter((tag) => tag !== null)
  return (
    <div data-note-change={change.kind} data-note-change-state={state ?? 'loading'}>
      <div className="flex min-h-6 items-center gap-2 py-0.5 text-sm text-text-muted">
        <ChangeIcon change={change} state={state} />
        <span
          className={cn(
            'min-w-0 flex-1 [overflow-wrap:anywhere]',
            undone && 'line-through decoration-text-muted/70 opacity-70',
          )}
        >
          <span className="font-medium text-text-secondary">{heading}</span>
          <span aria-hidden="true"> · </span>
          {/* A screen reader hears "Updated in Personal notes: from old to new". */}
          <span className="sr-only">: </span>
          {before === null ? null : (
            <>
              <span className="sr-only">from </span>
              <span className="text-text-tertiary line-through">{before}</span>
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> to </span>
            </>
          )}
          <span className="text-text-primary">{after}</span>
          {tags.map((tag) => (
            <span key={tag} className="text-xs">
              {' '}
              · {tag}
            </span>
          ))}
        </span>
        <ChangeAction
          change={change}
          state={state}
          pending={pending}
          label={`${heading} · ${after}`}
          onRevert={revert}
        />
      </div>
      {message ? (
        <p role="status" className="ml-5.5 text-xs text-text-muted">
          {message}
        </p>
      ) : null}
      {explanation.shown ? (
        <FirstSaveExplanation
          onGotIt={explanation.gotIt}
          onSeeNotes={explanation.seeNotes}
          onTurnOff={explanation.turnOff}
        />
      ) : null}
    </div>
  )
}

/**
 * A save or removal the user declined when it waited for them (#622 decision 15): "Not saved ·
 * <text>", with nothing to undo, since nothing changed.
 */
export function NoteDeclinedRow({ declined }: { readonly declined: DeclinedNoteChange }) {
  return (
    <div data-note-change="declined">
      <div className="flex min-h-6 items-center gap-2 py-0.5 text-sm text-text-muted">
        <BrainOff aria-hidden="true" className={ICON_CLASS} />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="font-medium text-text-secondary">{declinedNoteHeading(declined)}</span>
          <span aria-hidden="true"> · </span>
          <span className="text-text-tertiary">{declined.text}</span>
        </span>
      </div>
    </div>
  )
}

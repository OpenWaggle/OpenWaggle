import type {
  MemoryNoteSource,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import { useNavigate } from '@tanstack/react-router'
import { Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { untilLabel } from './memory-notes-format'
import { type MemoryNoteDraft, MemoryNoteEditor } from './MemoryNoteEditor'

/** What every row of the list shares: the set it belongs to and what the person can do. */
export interface MemoryNoteActions {
  readonly scope: MemoryNotesScope
  readonly editingId: string | null
  readonly busy: boolean
  readonly now: number
  readonly onPin: (note: MemoryNoteView) => void
  readonly onEdit: (note: MemoryNoteView | null) => void
  readonly onSave: (note: MemoryNoteView, draft: MemoryNoteDraft) => void
  readonly onDelete: (note: MemoryNoteView) => void
}

function Badge({ children, tone }: { readonly children: ReactNode; readonly tone?: 'error' }) {
  return (
    <span
      className={
        tone === 'error'
          ? 'inline-flex items-center rounded-full border border-error/30 px-2 text-xs text-error-text'
          : 'inline-flex items-center rounded-full border border-border px-2 text-xs text-text-secondary'
      }
    >
      {children}
    </span>
  )
}

function NoteSource(props: { readonly source: MemoryNoteSource; readonly chat: boolean }) {
  const navigate = useNavigate()
  const { source } = props
  if (source.kind === 'none') return <span>Written by you</span>
  if (source.kind === 'deleted-session') {
    return <span>From a deleted {props.chat ? 'Chat' : 'Session'}</span>
  }
  return (
    <span className="min-w-0">
      From{' '}
      <Button
        variant="unstyled"
        className="text-text-secondary underline decoration-border underline-offset-2 hover:text-text-primary"
        title={`Open “${source.title}”`}
        onClick={() =>
          void navigate({ to: '/sessions/$sessionId', params: { sessionId: source.sessionId } })
        }
      >
        {source.title}
      </Button>
    </span>
  )
}

/**
 * Who wrote the note and when: "Written by you · edited by you", a Session's name, or for a note
 * imported from another tool, its file and when the person added it, then any later edit.
 */
function NoteAuthorship({
  note,
  actions,
}: {
  readonly note: MemoryNoteView
  readonly actions: MemoryNoteActions
}) {
  const byUser = note.generatedBy === 'user'
  if (note.importedFrom !== undefined) {
    return (
      <>
        <span className="min-w-0">Imported from {note.importedFrom}</span>
        <span aria-hidden="true">·</span>
        <span>added by you {formatRelativeTime(note.createdAt, actions.now)}</span>
        {note.updatedAt > note.createdAt ? (
          <>
            <span aria-hidden="true">·</span>
            <span>edited by you {formatRelativeTime(note.updatedAt, actions.now)}</span>
          </>
        ) : null}
      </>
    )
  }
  return (
    <>
      <NoteSource source={note.source} chat={actions.scope.kind === 'personal'} />
      <span aria-hidden="true">·</span>
      <span>
        {byUser ? 'edited by you' : 'saved by the agent'}{' '}
        {formatRelativeTime(byUser ? note.updatedAt : note.createdAt, actions.now)}
      </span>
    </>
  )
}

function NoteMeta({
  note,
  actions,
}: {
  readonly note: MemoryNoteView
  readonly actions: MemoryNoteActions
}) {
  if (note.readOnly) {
    return (
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-tertiary">
        <span>
          Your page in the vault
          {note.pageFolder === undefined ? null : (
            <>
              {' '}
              in <code className="font-mono">{note.pageFolder}/</code>
            </>
          )}
        </span>
        <span aria-hidden="true">·</span>
        <span>changed {formatRelativeTime(note.updatedAt, actions.now)}</span>
        <Badge>Read-only</Badge>
        {note.overLimit ? <Badge tone="error">Not loaded: over the limit</Badge> : null}
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-tertiary">
      <NoteAuthorship note={note} actions={actions} />
      {note.confirmedByUserAt === undefined ? null : <Badge>Confirmed by you</Badge>}
      {note.expiresAt === undefined ? null : <Badge>{untilLabel(note.expiresAt)}</Badge>}
      {note.overLimit ? <Badge tone="error">Not loaded: over the limit</Badge> : null}
    </div>
  )
}

function IconAction(props: {
  readonly label: string
  readonly icon: ReactNode
  readonly disabled: boolean
  readonly onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
    </Button>
  )
}

/**
 * One note: its text, where it came from, its badges, and pin, edit and delete. A page the user
 * wrote in their vault offers only pin and unpin.
 */
export function MemoryNoteRow(props: {
  readonly note: MemoryNoteView
  readonly expired: boolean
  readonly actions: MemoryNoteActions
}) {
  const { note, actions } = props
  if (actions.editingId === note.id) {
    return (
      <li className="border-t border-border px-5 py-3 first:border-t-0">
        <MemoryNoteEditor
          note={note}
          busy={actions.busy}
          onSave={(draft) => actions.onSave(note, draft)}
          onCancel={() => actions.onEdit(null)}
        />
      </li>
    )
  }
  const pinned = note.load === 'always'
  return (
    <li className="flex items-start gap-3 border-t border-border px-5 py-3 first:border-t-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm text-text-primary [overflow-wrap:anywhere]">{note.text}</span>
        {note.details ? (
          <span className="line-clamp-2 text-xs text-text-secondary">{note.details}</span>
        ) : null}
        <NoteMeta note={note} actions={actions} />
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {props.expired ? null : (
          <IconAction
            label={pinned ? 'Unpin: load on demand' : 'Pin: always load'}
            icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
            disabled={actions.busy}
            onClick={() => actions.onPin(note)}
          />
        )}
        {/* A page the user wrote is theirs to change in the vault (#622 decision 24). */}
        {note.readOnly ? null : (
          <>
            <IconAction
              label="Edit"
              icon={<Pencil className="size-3.5" />}
              disabled={actions.busy}
              onClick={() => actions.onEdit(note)}
            />
            <IconAction
              label="Delete"
              icon={<Trash2 className="size-3.5" />}
              disabled={actions.busy}
              onClick={() => actions.onDelete(note)}
            />
          </>
        )}
      </div>
    </li>
  )
}

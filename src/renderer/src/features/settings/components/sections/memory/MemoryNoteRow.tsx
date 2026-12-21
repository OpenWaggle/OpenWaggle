import type {
  MemoryNoteSource,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import { useNavigate } from '@tanstack/react-router'
import { Blocks, ExternalLink, Hexagon, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { formatRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { MemoryBadge } from './MemoryBadge'
import { untilLabel } from './memory-notes-format'
import { COMB_PROVIDER_KEY } from './memory-providers-format'
import { type MemoryNoteDraft, MemoryNoteEditor } from './MemoryNoteEditor'

/** What every row of the list shares: the set it belongs to and what the person can do. */
export interface MemoryNoteActions {
  readonly scope: MemoryNotesScope
  readonly editingId: string | null
  readonly busy: boolean
  readonly now: number
  /** Each provider's name by key while more than one is on; null when the rows need not say. */
  readonly providerNames: ReadonlyMap<string, string> | null
  /** Every provider's display name by key, even when only one is on. */
  readonly allProviderNames?: ReadonlyMap<string, string>
  readonly onPin: (note: MemoryNoteView) => void
  readonly onEdit: (note: MemoryNoteView | null) => void
  readonly onSave: (note: MemoryNoteView, draft: MemoryNoteDraft) => void
  readonly onDelete: (note: MemoryNoteView) => void
  readonly onOpen: (note: MemoryNoteView) => void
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
 * Who wrote the note and when: a Session's name or "Written by you", for a note imported from
 * another tool its file and when the person added it, and for a read-only note when its provider
 * last changed it.
 */
function NoteAuthorship({
  note,
  actions,
}: {
  readonly note: MemoryNoteView
  readonly actions: MemoryNoteActions
}) {
  if (note.readOnly) {
    return <span>changed {formatRelativeTime(note.updatedAt, actions.now)}</span>
  }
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
  const byUser = note.generatedBy === 'user'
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

function isCombNote(note: MemoryNoteView) {
  return note.providerKey === undefined || note.providerKey === COMB_PROVIDER_KEY
}

function NoteMeta({
  note,
  actions,
}: {
  readonly note: MemoryNoteView
  readonly actions: MemoryNoteActions
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-tertiary">
      <NoteAuthorship note={note} actions={actions} />
      {note.folder === undefined ? null : (
        <>
          <span aria-hidden="true">·</span>
          <span className="min-w-0">
            in <code className="font-mono">{note.folder}/</code>
          </span>
        </>
      )}
      {note.readOnly ? <MemoryBadge>Read-only</MemoryBadge> : null}
      {/* "Confirmed by you" means an OpenWaggle desktop approval (ADR 0088), so Comb notes only. */}
      {isCombNote(note) && note.confirmedByUserAt !== undefined ? (
        <MemoryBadge>Confirmed by you</MemoryBadge>
      ) : null}
      {note.expiresAt === undefined ? null : (
        <MemoryBadge>{untilLabel(note.expiresAt)}</MemoryBadge>
      )}
      {note.overLimit ? <MemoryBadge tone="error">Not loaded: over the limit</MemoryBadge> : null}
    </div>
  )
}

/** The provider that holds the note, while more than one is on. */
function NoteProvider(props: {
  readonly note: MemoryNoteView
  readonly actions: MemoryNoteActions
}) {
  const names = props.actions.providerNames
  if (names === null) return null
  const key = props.note.providerKey ?? COMB_PROVIDER_KEY
  const name = names.get(key)
  if (name === undefined) return null
  const Icon = key === COMB_PROVIDER_KEY ? Hexagon : Blocks
  return (
    <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-text-tertiary">
      <Icon className="size-3" aria-hidden="true" />
      <span className="sr-only">In </span>
      {name}
    </span>
  )
}

function IconAction(props: {
  readonly label: string
  readonly title?: string
  readonly describedBy?: string
  readonly icon: ReactNode
  readonly disabled: boolean
  readonly onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      title={props.title ?? props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
    </Button>
  )
}

function shortenedReasonFor(note: MemoryNoteView, actions: MemoryNoteActions) {
  const key = note.providerKey ?? COMB_PROVIDER_KEY
  const name =
    actions.allProviderNames?.get(key) ?? actions.providerNames?.get(key) ?? 'its provider'
  return `This note is longer than Memory shows. Edit it where it is kept, in ${name}.`
}

/** Pin, and for a note OpenWaggle may change, edit and delete; Open where its provider keeps it. */
function NoteActions(props: {
  readonly note: MemoryNoteView
  readonly expired: boolean
  readonly actions: MemoryNoteActions
}) {
  const { note, actions } = props
  const pinned = note.load === 'always'
  const shortened = note.shortened === true
  const shortenedReasonId = useId()
  const shortenedReason = shortened ? shortenedReasonFor(note, actions) : undefined
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {note.openUrl === undefined ? null : (
        <IconAction
          label="Open where it is kept"
          icon={<ExternalLink className="size-3.5" />}
          disabled={false}
          onClick={() => actions.onOpen(note)}
        />
      )}
      {props.expired ? null : (
        <IconAction
          label={pinned ? 'Unpin: load on demand' : 'Pin: always load'}
          icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          disabled={actions.busy}
          onClick={() => actions.onPin(note)}
        />
      )}
      {/* A read-only note belongs to its provider: only its pin is OpenWaggle's (ADR 0097). */}
      {note.readOnly ? null : (
        <>
          {shortenedReason === undefined ? null : (
            <span id={shortenedReasonId} className="sr-only">
              {shortenedReason}
            </span>
          )}
          <IconAction
            label="Edit"
            {...(shortenedReason === undefined
              ? {}
              : { title: shortenedReason, describedBy: shortenedReasonId })}
            icon={<Pencil className="size-3.5" />}
            disabled={actions.busy || shortened}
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
  )
}

/**
 * One note: its text, where it came from, its badges, the provider that holds it while several are
 * on, and pin, edit and delete. A read-only note offers only pin and unpin.
 */
export function MemoryNoteRow(props: {
  readonly note: MemoryNoteView
  readonly expired: boolean
  readonly actions: MemoryNoteActions
}) {
  const { note, actions } = props
  if (actions.editingId === note.id && note.readOnly !== true && note.shortened !== true) {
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
  return (
    <li className="flex items-start gap-3 border-t border-border px-5 py-3 first:border-t-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm text-text-primary [overflow-wrap:anywhere]">{note.text}</span>
        {note.details ? (
          <span className="line-clamp-2 text-xs text-text-secondary">{note.details}</span>
        ) : null}
        <NoteMeta note={note} actions={actions} />
      </div>
      <NoteProvider note={note} actions={actions} />
      <NoteActions note={note} expired={props.expired} actions={actions} />
    </li>
  )
}

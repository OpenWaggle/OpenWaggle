import type { NoteRecord } from '@shared/types/memory'
import type {
  MemoryNotesCommand,
  MemoryNotesPage,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import type { MemoryNoteDraft } from './MemoryNoteEditor'
import { type MemoryNoteActions, MemoryNoteRow } from './MemoryNoteRow'
import { AlwaysLoadedMeter } from './AlwaysLoadedMeter'
import {
  type Deletion,
  DeletionLine,
  OverLimitNotice,
  plural,
  SkippedProviders,
} from './MemoryNotesNotices'
import { NoteLinkApprovalDialog } from './NoteLinkApprovalDialog'
import { useManageMemoryNotes } from './use-memory-notes'
import { useNoteLink } from './use-note-link'

/** Rows a group renders at first, and adds at each Show more: a provider can hold thousands. */
const ROWS_PER_STEP = 200

function NoteGroup(props: {
  readonly title: string
  readonly summary: string
  readonly notes: readonly MemoryNoteView[]
  readonly empty: string
  readonly actions: MemoryNoteActions
  readonly expired?: true
  readonly aside?: ReactNode
  readonly footer?: ReactNode
}) {
  const [shown, setShown] = useState(ROWS_PER_STEP)
  const more = Math.min(ROWS_PER_STEP, props.notes.length - shown)
  return (
    <section
      aria-label={props.title}
      className="overflow-hidden rounded-lg border border-border bg-bg-card"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-bg-secondary px-5 py-2.5">
        <h4 className="text-sm font-semibold text-text-primary">{props.title}</h4>
        <span className="text-xs text-text-tertiary">{props.summary}</span>
        <span className="flex-1" />
        {props.aside}
      </div>
      {props.footer}
      {props.notes.length === 0 ? (
        <p className="px-5 py-3 text-xs text-text-tertiary">{props.empty}</p>
      ) : (
        <ul>
          {props.notes.slice(0, shown).map((note) => (
            <MemoryNoteRow
              key={note.id}
              note={note}
              expired={props.expired === true}
              actions={props.actions}
            />
          ))}
        </ul>
      )}
      {more > 0 ? (
        <div className="border-t border-border px-5 py-2">
          <Button size="xs" onClick={() => setShown(shown + ROWS_PER_STEP)}>
            Show {String(more)} more
          </Button>
        </div>
      ) : null}
    </section>
  )
}

/** The changes the page makes, each followed by a fresh read of the list. */
function useNoteActions(
  scope: MemoryNotesScope,
  now: number,
  providerNames: ReadonlyMap<string, string> | null,
  allProviderNames?: ReadonlyMap<string, string>,
) {
  const manage = useManageMemoryNotes()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [deletion, setDeletion] = useState<Deletion | null>(null)
  const link = useNoteLink(scope, setMessage)

  async function send(command: MemoryNotesCommand, onDone?: () => void) {
    setBusy(true)
    setMessage(null)
    try {
      const result = await manage(command)
      if (result.kind === 'refused') setMessage(result.message)
      else onDone?.()
      if (result.kind === 'deleted') {
        if (result.message !== undefined) setMessage(result.message)
        if (result.notes.length > 0) setDeletion({ notes: result.notes })
      }
    } catch (cause) {
      setMessage(ipcFailureMessage(cause, 'Nothing changed: the notes could not be reached.'))
    } finally {
      setBusy(false)
    }
  }
  const run = (command: MemoryNotesCommand, onDone?: () => void) => void send(command, onDone)

  const actions: MemoryNoteActions = {
    scope,
    editingId,
    busy,
    now,
    providerNames,
    ...(allProviderNames === undefined ? {} : { allProviderNames }),
    onPin: (note) =>
      run({
        operation: 'set-load',
        scope,
        noteId: note.id,
        load: note.load === 'always' ? 'on-demand' : 'always',
      }),
    onEdit: (note) => {
      setMessage(null)
      setEditingId(note?.id ?? null)
    },
    onSave: (note, draft: MemoryNoteDraft) =>
      run({ operation: 'edit', scope, noteId: note.id, ...draft }, () => setEditingId(null)),
    onDelete: (note) => run({ operation: 'delete', scope, noteIds: [note.id] }),
    onOpen: link.open,
  }
  return {
    actions,
    link,
    message,
    deletion,
    deleteExpired: () => run({ operation: 'delete-expired', scope }),
    undoDeletion: (notes: readonly NoteRecord[]) =>
      run({ operation: 'restore', scope, notes }, () => setDeletion(null)),
  }
}

function LoadedNotes(props: {
  readonly page: Extract<MemoryNotesPage, { kind: 'loaded' }>
  readonly scope: MemoryNotesScope
  /** When the page was read, for "saved 2 days ago". */
  readonly readAt: number
  readonly providerNames: ReadonlyMap<string, string> | null
  readonly allProviderNames?: ReadonlyMap<string, string>
}) {
  const { page } = props
  const notes = useNoteActions(
    props.scope,
    props.readAt,
    props.providerNames,
    props.allProviderNames,
  )
  return (
    <div className="space-y-3">
      <SkippedProviders page={page} />
      <NoteGroup
        title="Always loaded"
        summary={plural(page.alwaysLoaded.notes.length, 'note')}
        notes={page.alwaysLoaded.notes}
        empty="No pinned notes. Pin a note to load it at the start of every Session."
        actions={notes.actions}
        aside={<AlwaysLoadedMeter group={page.alwaysLoaded} />}
        footer={<OverLimitNotice group={page.alwaysLoaded} />}
      />
      <NoteGroup
        title="On demand"
        summary={`${plural(page.onDemand.length, 'note')} · the agent finds them by searching`}
        notes={page.onDemand}
        empty="No on-demand notes."
        actions={notes.actions}
      />
      {page.expired.length > 0 ? (
        <NoteGroup
          title="Expired"
          summary={`${plural(page.expired.length, 'note')} · no longer loaded or found`}
          notes={page.expired}
          empty=""
          actions={notes.actions}
          expired
          aside={
            <Button size="xs" disabled={notes.actions.busy} onClick={notes.deleteExpired}>
              Delete expired
            </Button>
          }
        />
      ) : null}
      {notes.message ? (
        <p role="alert" className="text-xs text-error-text">
          {notes.message}
        </p>
      ) : null}
      <DeletionLine
        deletion={notes.deletion}
        busy={notes.actions.busy}
        onUndo={notes.undoDeletion}
      />
      {notes.link.question === null ? null : (
        <NoteLinkApprovalDialog
          question={notes.link.question}
          busy={notes.link.opening}
          onAllow={notes.link.allow}
          onCancel={notes.link.cancel}
        />
      )}
    </div>
  )
}

/**
 * Every note of the set, grouped as Sessions load them (#622 decision 20, option A), from every
 * provider that is on (ADR 0097; maintainer's pick: several on, one saves), each row naming its
 * provider while there are several.
 */
export function MemoryNotesList(props: {
  readonly scope: MemoryNotesScope
  readonly query: UseQueryResult<MemoryNotesPage>
  readonly providerNames: ReadonlyMap<string, string> | null
  readonly allProviderNames?: ReadonlyMap<string, string>
}) {
  const { query } = props
  const heading = props.scope.kind === 'personal' ? 'Personal notes' : 'Project notes'
  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold text-text-primary">{heading}</h3>
        {props.providerNames === null ? null : (
          <p className="text-xs text-text-tertiary">
            From every provider that is on. Each note stays in the provider that has it; editing or
            deleting it changes it there.
          </p>
        )}
      </div>
      {query.isPending ? <p className="text-xs text-text-tertiary">Loading notes…</p> : null}
      {query.isError ? (
        <div role="alert" className="flex items-center gap-3 text-xs text-error-text">
          The notes could not be read.
          <Button size="xs" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : null}
      {query.data?.kind === 'unavailable' ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/30 bg-warning/5 px-5 py-3 text-xs text-text-secondary"
        >
          These notes cannot be read now: {query.data.reason}
        </p>
      ) : null}
      {query.data?.kind === 'loaded' ? (
        <LoadedNotes
          page={query.data}
          scope={props.scope}
          readAt={query.dataUpdatedAt}
          providerNames={props.providerNames}
          {...(props.allProviderNames === undefined
            ? {}
            : { allProviderNames: props.allProviderNames })}
        />
      ) : null}
    </div>
  )
}

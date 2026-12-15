import type { NoteRecord } from '@shared/types/memory'
import type {
  MemoryAlwaysLoadedGroup,
  MemoryNotesCommand,
  MemoryNotesPage,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { projectMemorySettings } from '@shared/domain/project-memory-settings'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import type { MemoryNoteDraft } from './MemoryNoteEditor'
import { type MemoryNoteActions, MemoryNoteRow } from './MemoryNoteRow'
import { AlwaysLoadedMeter } from './AlwaysLoadedMeter'
import { useManageMemoryNotes } from './use-memory-notes'

interface Deletion {
  readonly notes: readonly NoteRecord[]
}

function plural(count: number, one: string) {
  return `${String(count)} ${count === 1 ? one : `${one}s`}`
}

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
  return (
    <section
      aria-label={props.title}
      className="overflow-hidden rounded-lg border border-border bg-bg"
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
          {props.notes.map((note) => (
            <MemoryNoteRow
              key={note.id}
              note={note}
              expired={props.expired === true}
              actions={props.actions}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function OverLimitNotice({ group }: { readonly group: MemoryAlwaysLoadedGroup }) {
  if (group.overLimit === 0) return null
  const loaded = group.notes.length - group.overLimit
  return (
    <p role="status" className="border-b border-border px-5 py-2 text-xs text-error-text">
      Over the limit: Sessions load the first {plural(loaded, 'note')} and leave out{' '}
      {String(group.overLimit)}. Unpin or shorten notes so every pinned note loads.
    </p>
  )
}

/** The changes the page makes, each followed by a fresh read of the list. */
function useNoteActions(scope: MemoryNotesScope, now: number) {
  const manage = useManageMemoryNotes()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [deletion, setDeletion] = useState<Deletion | null>(null)

  async function send(command: MemoryNotesCommand, onDone?: () => void) {
    setBusy(true)
    setMessage(null)
    try {
      const result = await manage(command)
      if (result.kind === 'refused') setMessage(result.message)
      else onDone?.()
      if (result.kind === 'deleted' && result.notes.length > 0) setDeletion({ notes: result.notes })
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
    onMove: (note) =>
      scope.kind === 'project'
        ? run({ operation: 'move-to-personal', projectPath: scope.projectPath, noteId: note.id })
        : undefined,
    onDelete: (note) => run({ operation: 'delete', scope, noteIds: [note.id] }),
  }
  return {
    actions,
    message,
    deletion,
    deleteExpired: () => run({ operation: 'delete-expired', scope }),
    undoDeletion: (notes: readonly NoteRecord[]) =>
      run({ operation: 'restore', scope, notes }, () => setDeletion(null)),
  }
}

function DeletionLine(props: {
  readonly deletion: Deletion | null
  readonly busy: boolean
  readonly onUndo: (notes: readonly NoteRecord[]) => void
}) {
  const { deletion } = props
  if (!deletion) return null
  const [first] = deletion.notes
  const what =
    deletion.notes.length === 1 && first ? `“${first.text}”` : plural(deletion.notes.length, 'note')
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-lg border border-border bg-bg-secondary px-5 py-2 text-xs text-text-secondary"
    >
      <span className="min-w-0 flex-1 truncate">Deleted {what}</span>
      <Button size="xs" disabled={props.busy} onClick={() => props.onUndo(deletion.notes)}>
        Undo
      </Button>
    </div>
  )
}

function useKeepsProjectNotes(scope: MemoryNotesScope) {
  const byProject = usePreferencesStore((state) => state.settings.memoryByProject)
  return (
    scope.kind === 'personal' ||
    projectMemorySettings(byProject, scope.projectPath).keepProjectNotes
  )
}

function LoadedNotes(props: {
  readonly page: Extract<MemoryNotesPage, { kind: 'loaded' }>
  readonly scope: MemoryNotesScope
  /** When the page was read, for "saved 2 days ago". */
  readonly readAt: number
}) {
  const { page } = props
  const keeps = useKeepsProjectNotes(props.scope)
  const notes = useNoteActions(props.scope, props.readAt)
  const total = page.alwaysLoaded.notes.length + page.onDemand.length + page.expired.length
  if (!keeps && total === 0) {
    return (
      <p className="rounded-lg border border-border bg-bg px-5 py-3 text-xs text-text-tertiary">
        This project keeps no notes. Turn on “Keep notes for this project” to let its Sessions save
        them.
      </p>
    )
  }
  return (
    <div className="space-y-3">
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
    </div>
  )
}

/** Every note of the set, grouped as Sessions load them (#622 decision 20, option A). */
export function MemoryNotesList(props: {
  readonly scope: MemoryNotesScope
  readonly query: UseQueryResult<MemoryNotesPage>
}) {
  const { query } = props
  const heading = props.scope.kind === 'personal' ? 'Personal notes' : 'Project notes'
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-text-primary">{heading}</h3>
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
        <LoadedNotes page={query.data} scope={props.scope} readAt={query.dataUpdatedAt} />
      ) : null}
    </div>
  )
}

import type { MemoryNotesCopyReport } from '@shared/types/memory-notes-page'
import type { MemoryProviderView } from '@shared/types/memory-providers'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { Select } from '@/shared/ui/Select'
import type { NotesCopyControls } from './use-copy-notes'

// The shared Spinner would become a chunk of its own once these dialogs load on demand, one more
// request before a chat is ready; this is the same small ring.
function BusyIndicator() {
  return (
    <output
      aria-label="Loading"
      className="block size-3 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70"
    />
  )
}

function notesCount(count: number) {
  return `${String(count)} ${count === 1 ? 'note' : 'notes'}`
}

/** Nothing was saved because every note failed or a set could not be read. */
function nothingCopied(report: MemoryNotesCopyReport) {
  return (
    report.copied === 0 &&
    report.skipped === 0 &&
    (report.failed.length > 0 || report.unread.length > 0)
  )
}

/** The copy's counts, then each pinned note now on demand, then each note that was not copied. */
function CopyReport(props: { readonly report: MemoryNotesCopyReport }) {
  const { report } = props
  return (
    <div className="mt-2 space-y-2 text-xs leading-5 text-text-secondary">
      <p role="status">
        Copied {notesCount(report.copied)}
        {report.skipped > 0 ? `, skipped ${String(report.skipped)} already there` : ''}
        {report.failed.length > 0 ? `, ${String(report.failed.length)} failed` : ''}. The originals
        are left as they were.
      </p>
      {report.unpinned.length > 0 ? (
        <div>
          <p>Copied on demand, because pinned they would go over the always-loaded limit:</p>
          <ul className="list-disc pl-5">
            {report.unpinned.map((note) => (
              <li key={note.noteId}>{note.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {report.shortened.length > 0 ? (
        <div>
          <p>Copied shortened, because the source note was longer than a note can be:</p>
          <ul className="list-disc pl-5">
            {report.shortened.map((note) => (
              <li key={note.noteId}>{note.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {report.failed.length > 0 || report.unread.length > 0 ? (
        <div role="alert" className="text-error-text">
          <p>Not copied:</p>
          <ul className="list-disc pl-5">
            {report.unread.map((set) => (
              <li key={set.scope.kind === 'personal' ? 'personal' : set.scope.projectPath}>
                {set.scope.kind === 'personal'
                  ? 'Personal notes'
                  : `Project notes of ${set.scope.projectPath}`}
                : {set.reason}
              </li>
            ))}
            {report.failed.map((note) => (
              <li key={note.noteId}>
                “{note.text}”: {note.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function ProviderSelect(props: {
  readonly label: string
  readonly value: string
  readonly providers: readonly MemoryProviderView[]
  readonly disabled: boolean
  readonly onChange: (key: string) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-10 text-xs text-text-secondary">
        {props.label}
      </label>
      <Select
        id={id}
        selectSize="xs"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      >
        {props.providers.map((provider) => (
          <option key={provider.key} value={provider.key}>
            {provider.name}
          </option>
        ))}
      </Select>
    </div>
  )
}

/** "Copy your N notes from … into …?", or why there is nothing to copy. */
function CopyQuestion(props: { readonly controls: NotesCopyControls }) {
  const { from, to, count } = props.controls
  if (from === null || to === null) return null
  if (count.isPending) {
    return (
      <p className="flex items-center gap-2 text-xs text-text-tertiary">
        <BusyIndicator /> Counting the notes in {from.name}…
      </p>
    )
  }
  if (count.isError || count.data?.kind === 'unavailable') {
    const reason = count.data?.kind === 'unavailable' ? count.data.reason : 'Try again later.'
    return (
      <p role="alert" className="text-xs text-error-text">
        Your notes in {from.name} cannot be read now: {reason}
      </p>
    )
  }
  const notes = count.data?.kind === 'counted' ? count.data.notes : 0
  return (
    <p className="text-sm font-medium text-text-primary">
      {notes === 0
        ? `${from.name} has no notes to copy.`
        : `Copy your ${notesCount(notes)} from ${from.name} into ${to.name}?`}
    </p>
  )
}

function ChooseStep(props: {
  readonly controls: NotesCopyControls
  readonly providers: readonly MemoryProviderView[]
  readonly onClose: () => void
}) {
  const { controls } = props
  const busy = controls.state.step === 'copying'
  const counted = controls.count.data?.kind === 'counted' ? controls.count.data.notes : 0
  return (
    <>
      <div className="mt-3 flex flex-col gap-2">
        <ProviderSelect
          label="From"
          value={controls.from?.key ?? ''}
          providers={props.providers}
          disabled={busy}
          onChange={controls.chooseFrom}
        />
        <ProviderSelect
          label="Into"
          value={controls.to?.key ?? ''}
          providers={props.providers}
          disabled={busy}
          onChange={controls.chooseTo}
        />
      </div>
      <div className="mt-3">
        <CopyQuestion controls={controls} />
      </div>
      <p className="mt-2 text-xs leading-5 text-text-secondary">
        Copy keeps each note as it is, pinned ones included. Your notes stay where they are too. A
        note already there is skipped, and read-only notes are never copied.
      </p>
      {controls.error ? (
        <p role="alert" className="mt-2 text-xs text-error-text">
          {controls.error}
        </p>
      ) : null}
      {busy ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-text-tertiary">
          <BusyIndicator /> Copying notes…
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={busy} onClick={props.onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || counted === 0}
          onClick={controls.copy}
        >
          Copy
        </Button>
      </div>
    </>
  )
}

/**
 * Copy notes between two Memory providers (#622 decision 5, ADR 0097): how many notes the copy
 * takes first, then what it did, with the pinned notes it copied on demand and the notes it could
 * not copy. The originals stay where they are. It loads on demand, so its controls come from the
 * page (`useNotesCopy`).
 */
export function CopyNotesDialog(props: {
  readonly controls: NotesCopyControls
  readonly providers: readonly MemoryProviderView[]
  readonly onClose: () => void
}) {
  const { controls } = props
  const titleId = useId()
  const { state } = controls
  if (state.step === 'copied') {
    return (
      <ModalDialog labelledBy={titleId} onClose={props.onClose}>
        <div className="p-5">
          <h2 id={titleId} className="text-sm font-semibold text-text-primary">
            {nothingCopied(state.report)
              ? 'Notes not copied'
              : `Notes copied into ${state.to.name}`}
          </h2>
          <CopyReport report={state.report} />
          <div className="mt-5 flex justify-end">
            <Button variant="primary" size="sm" onClick={props.onClose}>
              Done
            </Button>
          </div>
        </div>
      </ModalDialog>
    )
  }
  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={props.onClose}
      dismissible={state.step !== 'copying'}
    >
      <div className="p-5">
        <h2 id={titleId} className="text-sm font-semibold text-text-primary">
          Copy notes
        </h2>
        <ChooseStep controls={controls} providers={props.providers} onClose={props.onClose} />
      </div>
    </ModalDialog>
  )
}

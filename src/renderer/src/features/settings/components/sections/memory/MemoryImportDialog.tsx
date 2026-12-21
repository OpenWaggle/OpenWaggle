import type { MemoryImportSource, MemoryNotesImportReport } from '@shared/types/memory-note-import'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { MemoryImportReview } from './MemoryImportReview'
import type { MemoryImportControls } from './use-memory-import'

const TOOL_NAMES = { hermes: 'Hermes', openclaw: 'OpenClaw' } as const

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

function entriesCount(count: number) {
  return `${String(count)} ${count === 1 ? 'entry' : 'entries'}`
}

/** "Hermes · USER.md", with the profile when it is not the default one. */
function sourceName(source: MemoryImportSource) {
  const name = `${TOOL_NAMES[source.tool]} · ${source.file}`
  return source.profile === undefined ? name : `${name} · profile ${source.profile}`
}

/** The memory files found on this computer, each a button, and Choose a file…. */
function SourceList(props: { readonly controls: MemoryImportControls }) {
  const { sources } = props.controls
  if (sources.isPending) {
    return (
      <p className="mt-3 flex items-center gap-2 text-xs text-text-tertiary">
        <BusyIndicator /> Looking for memory files…
      </p>
    )
  }
  const found = sources.data?.sources ?? []
  return (
    <div className="mt-3 flex flex-col gap-2">
      {found.length === 0 ? (
        <p className="text-xs text-text-secondary">
          No Hermes or OpenClaw memory was found on this computer.
        </p>
      ) : (
        <ul aria-label="Memory files found" className="flex flex-col gap-1">
          {found.map((source) => (
            <li key={source.path}>
              <Button
                variant="row"
                size="sm"
                onClick={() => props.controls.reviewFound(source.path)}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-text-primary">{sourceName(source)}</span>
                  <span className="truncate text-xs text-text-tertiary">{source.path}</span>
                </span>
                <span className="text-xs text-text-tertiary">{entriesCount(source.entries)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button size="sm" onClick={props.controls.chooseFile}>
          Choose a file…
        </Button>
      </div>
    </div>
  )
}

/** What the import did, then each note that failed. */
function ImportReport(props: { readonly report: MemoryNotesImportReport }) {
  const { report } = props
  return (
    <div className="mt-2 space-y-2 text-xs leading-5 text-text-secondary">
      <p role="status">
        Imported {notesCount(report.imported)}
        {report.skipped.length > 0
          ? `, skipped ${String(report.skipped.length)} already in your notes`
          : ''}
        {report.failed.length > 0 ? `, ${String(report.failed.length)} failed` : ''}.
      </p>
      {report.failed.length > 0 ? (
        <div role="alert" className="text-error-text">
          <p>Not imported:</p>
          <ul className="list-disc pl-5">
            {report.failed.map((note) => (
              <li key={note.text}>
                “{note.text}”: {note.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function title(controls: MemoryImportControls) {
  const { state } = controls
  if (state.step === 'done') return 'Notes imported'
  if (state.step === 'review' || state.step === 'importing') return `Review ${state.origin}`
  return 'Import from other tools'
}

function ReviewFooter(props: {
  readonly controls: MemoryImportControls
  readonly onClose: () => void
}) {
  const { state } = props.controls
  if (state.step !== 'review' && state.step !== 'importing') return null
  const ticked = state.drafts.filter((draft) => draft.ticked).length
  const busy = state.step === 'importing'
  return (
    <div className="mt-5 flex items-center justify-end gap-2">
      {busy ? (
        <span className="mr-auto flex items-center gap-2 text-xs text-text-tertiary">
          <BusyIndicator /> Importing notes…
        </span>
      ) : null}
      <Button variant="ghost" size="sm" disabled={busy} onClick={props.controls.back}>
        Back
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={props.onClose}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        disabled={busy || ticked === 0}
        onClick={props.controls.importNotes}
      >
        Import {notesCount(ticked)}
      </Button>
    </div>
  )
}

function DialogBody(props: { readonly controls: MemoryImportControls }) {
  const { controls } = props
  const { state } = controls
  if (state.step === 'sources') return <SourceList controls={controls} />
  if (state.step === 'reading') {
    return (
      <p className="mt-3 flex items-center gap-2 text-xs text-text-tertiary">
        <BusyIndicator /> Reading the file…
      </p>
    )
  }
  if (state.step === 'done') return <ImportReport report={state.report} />
  return (
    <MemoryImportReview
      origin={state.origin}
      drafts={state.drafts}
      limits={controls.limits}
      onToggle={controls.toggle}
      onEdit={controls.edit}
    />
  )
}

function introduction(state: MemoryImportControls['state'], destination: string | null) {
  if (state.step !== 'review' && state.step !== 'importing') {
    return 'OpenWaggle reads these files and never changes them. You review every note before it is saved.'
  }
  const where =
    destination === null ? 'your Personal notes' : `your Personal notes in ${destination}`
  return `Untick what you do not want, or edit a note first. Imported notes go to ${where} and load on demand, so the agent finds them by searching.`
}

/**
 * Import from other tools (#622 slice 16): the memory files found here (Hermes, each of its
 * profiles, OpenClaw) or a chosen Markdown file, split into draft notes the person ticks, unticks
 * and edits, then saved where new notes go. Nothing is saved until Import; the files themselves
 * are never changed. It loads on demand, so its controls come from the page (`useMemoryImport`).
 */
export function MemoryImportDialog(props: {
  readonly controls: MemoryImportControls
  readonly onClose: () => void
}) {
  const { controls } = props
  const titleId = useId()
  const { state } = controls
  const busy = state.step === 'importing'
  return (
    <ModalDialog labelledBy={titleId} onClose={props.onClose} dismissible={!busy}>
      <div className="p-5">
        <h2 id={titleId} className="text-sm font-semibold text-text-primary">
          {title(controls)}
        </h2>
        <p className="mt-2 text-xs leading-5 text-text-secondary">
          {introduction(state, controls.destination)}
        </p>
        {controls.error ? (
          <p role="alert" className="mt-2 text-xs text-error-text">
            {controls.error}
          </p>
        ) : null}
        <DialogBody controls={controls} />
        <ReviewFooter controls={controls} onClose={props.onClose} />
        {state.step === 'sources' || state.step === 'reading' || state.step === 'done' ? (
          <div className="mt-5 flex justify-end">
            <Button
              variant={state.step === 'done' ? 'primary' : 'ghost'}
              size="sm"
              onClick={props.onClose}
            >
              {state.step === 'done' ? 'Done' : 'Cancel'}
            </Button>
          </div>
        ) : null}
      </div>
    </ModalDialog>
  )
}

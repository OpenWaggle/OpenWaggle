import type { MemoryNotesCopyReport } from '@shared/types/memory-notes-page'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { Spinner } from '@/shared/ui/Spinner'
import { memoryProviderOption } from './memory-provider-options'
import type { CopyOutcome, ProviderSwitch } from './use-provider-switch'

function notesCount(count: number) {
  return `${String(count)} ${count === 1 ? 'note' : 'notes'}`
}

/** Where notes are kept after the copy, and why when the switch did not happen. */
function outcomeSentence(outcome: CopyOutcome, from: string, to: string) {
  if (outcome.kind === 'switched') return `Notes are now kept in ${to}.`
  if (outcome.kind === 'nothing-copied') {
    return `Nothing could be copied, so notes are still kept in ${from}.`
  }
  return `The switch to ${to} could not be saved: ${outcome.reason} Notes are still kept in ${from}; choose ${to} again.`
}

function reportTitle(outcome: CopyOutcome, to: string) {
  if (outcome.kind === 'switched') return `Notes copied into ${to}`
  if (outcome.kind === 'nothing-copied') return 'Notes not copied'
  return 'Notes copied, but the switch was not saved'
}

/** The copy's counts, then each note that failed and each pinned note that now loads on demand. */
function CopyReport(props: {
  readonly report: MemoryNotesCopyReport
  readonly outcome: CopyOutcome
  readonly from: string
  readonly to: string
}) {
  const { report } = props
  return (
    <div className="mt-2 space-y-2 text-xs leading-5 text-text-secondary">
      <p role="status">
        Copied {notesCount(report.copied)}
        {report.skipped > 0 ? `, skipped ${String(report.skipped)} already there` : ''}
        {report.failed.length > 0 ? `, ${String(report.failed.length)} failed` : ''}.{' '}
        {outcomeSentence(props.outcome, props.from, props.to)} The originals are left as they were.
      </p>
      {report.unpinned.length > 0 ? (
        <div>
          <p>Copied on demand, because pinned they would go over the always-loaded limit there:</p>
          <ul className="list-disc pl-5">
            {report.unpinned.map((note) => (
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

function question(state: Extract<ProviderSwitch, { step: 'asking' | 'copying' }>, to: string) {
  if (state.notes === null) return `Start empty in ${to}?`
  return `Copy your ${notesCount(state.notes)} into ${to}?`
}

/**
 * "Copy your N notes into …?" when the user switches where notes are kept (#622 decision 5): Copy,
 * Start empty, or Cancel, which keeps the provider in use. Then the copy's report.
 */
export function ProviderSwitchDialog(props: {
  readonly state: Exclude<ProviderSwitch, { step: 'idle' | 'counting' }>
  readonly onCopy: () => void
  readonly onStartEmpty: () => void
  readonly onClose: () => void
}) {
  const { state } = props
  const titleId = useId()
  const from = memoryProviderOption(state.from).target
  const to = memoryProviderOption(state.to).target
  const busy = state.step === 'copying'

  if (state.step === 'copied') {
    return (
      <ModalDialog labelledBy={titleId} onClose={props.onClose}>
        <div className="p-5">
          <h2 id={titleId} className="text-sm font-semibold text-text-primary">
            {reportTitle(state.outcome, to)}
          </h2>
          <CopyReport report={state.report} outcome={state.outcome} from={from} to={to} />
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
    <ModalDialog labelledBy={titleId} onClose={props.onClose} dismissible={!busy}>
      <div className="p-5">
        <h2 id={titleId} className="text-sm font-semibold text-text-primary">
          {question(state, to)}
        </h2>
        <p className="mt-2 text-xs leading-5 text-text-secondary">
          {state.step === 'asking' && state.unreadable
            ? `Your notes in ${from} cannot be read now: ${state.unreadable}`
            : `Copy keeps each note as it is, pinned ones included. Your notes in ${from} stay there, so you can switch back. Start empty leaves them there too.`}
        </p>
        {busy ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-text-tertiary">
            <Spinner size="sm" /> Copying notes…
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={props.onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy} onClick={props.onStartEmpty}>
            Start empty
          </Button>
          {state.notes === null ? null : (
            <Button variant="primary" size="sm" disabled={busy} onClick={props.onCopy}>
              Copy
            </Button>
          )}
        </div>
      </div>
    </ModalDialog>
  )
}

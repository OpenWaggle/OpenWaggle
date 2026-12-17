import type {
  AgentLoopConfirmInteraction,
  AgentLoopNoteApproval,
} from '@shared/types/agent-loop-interaction'
import { type Ref, useState } from 'react'
import { DOCKED_CARD_TITLE_ATTRIBUTE } from '@/shared/hooks/useDockedCardFold'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  DockedCardActions,
  DockedCardHeader,
  type DockedCardLayout,
} from '@/shared/ui/DockedCardActions'
import { Textarea } from '@/shared/ui/Textarea'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'
import type { RibbonResponse } from './AgentAuthorizationRibbon'
import { RibbonKind } from './AuthorizationRibbonIdentity'
import { useChatDisplayText } from './ChatDisplayPathContext'

/** The tag a note approval shows where an authorization names its tool. */
export const NOTE_APPROVAL_REQUESTER = 'Memory'

/** One line of note and room for a second while it is edited. */
const NOTE_FIELD_ROWS = 2

type NoteApprovalRequest = AgentLoopConfirmInteraction & { readonly note: AgentLoopNoteApproval }

const DECISION_LABELS = {
  save: { decline: 'Don’t save', approve: 'Save note' },
  remove: { decline: 'Don’t remove', approve: 'Remove note' },
} as const

/** The note as the agent wrote it, or the field the user edits it in. */
function NoteText({
  editing,
  draft,
  busy,
  onDraft,
  text,
}: {
  readonly editing: boolean
  readonly draft: string
  readonly busy: boolean
  readonly onDraft: (draft: string) => void
  readonly text: string
}) {
  const displayText = useChatDisplayText(text)
  if (editing) {
    return (
      <Textarea
        aria-label="Note text"
        className="mt-1"
        disabled={busy}
        resize="vertical"
        rows={NOTE_FIELD_ROWS}
        value={draft}
        onChange={(event) => onDraft(event.currentTarget.value)}
      />
    )
  }
  return (
    <p className="mt-0.5 text-xs whitespace-pre-line text-text-primary wrap-anywhere">
      “{displayText}”
    </p>
  )
}

/** The notes a correction replaces, under the new text. */
function ReplacedNotes({ texts }: { readonly texts: readonly string[] }) {
  const displayText = useChatDisplayText(texts.map((text) => `“${text}”`).join('\n'))
  return (
    <p className="mt-0.5 text-xs whitespace-pre-line text-text-muted wrap-anywhere">
      Replaces {displayText}
    </p>
  )
}

/**
 * The details a save keeps with the note, folded under the line: the user approves them too, so
 * the card offers them, but they can run to a few paragraphs.
 */
function NoteDetails({ details }: { readonly details: string | undefined }) {
  const displayDetails = useChatDisplayText(details ?? '')
  if (details === undefined) return null
  return (
    <details className="mt-0.5 text-xs text-text-muted">
      <summary className="cursor-pointer hover:text-text-primary">Details</summary>
      <p className="mt-0.5 max-h-32 overflow-y-auto whitespace-pre-line text-text-secondary wrap-anywhere">
        {displayDetails}
      </p>
    </details>
  )
}

function NoteApprovalError({ message }: { readonly message: string }) {
  return (
    <p className="mt-2 text-xs leading-5 text-error wrap-anywhere" role="alert">
      {message}
    </p>
  )
}

/**
 * A note save, or removal, that waits for the user (#622 decision 15, ADR 0088): the inline
 * NEEDS DECISION card of the approved prototype, with the note and the line that says why it asks.
 * Don't save, Edit… and Save note; Edit… turns the note into a field and Save note saves what it
 * holds. A removal cannot be edited. Like the authorization row it is added above the composer and
 * changes nothing about it.
 */
export function NoteApprovalRibbon({
  ref,
  interaction,
  queuedCount,
  response,
  layout,
}: {
  readonly ref?: Ref<HTMLElement>
  readonly interaction: NoteApprovalRequest
  readonly queuedCount: number
  readonly response: RibbonResponse
  readonly layout: DockedCardLayout
}) {
  const { note } = interaction
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.text)
  const title = useChatDisplayText(interaction.title)
  const reason = useChatDisplayText(note.reason)
  const displayError = useChatDisplayText(response.error ?? '')
  const labels = DECISION_LABELS[note.change]
  const edited = draft.trim()
  const titleId = `note-approval-${interaction.interactionId}`
  const approve = () =>
    response.submit(
      edited !== note.text.trim()
        ? { kind: 'confirm', accepted: true, noteText: edited }
        : { kind: 'confirm', accepted: true },
    )
  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      className={cn(
        'border-b border-border/60 px-4',
        layout.pinned && 'flex flex-col',
        layout.toggle === null ? 'pb-2.5' : 'pb-1',
      )}
      data-note-approval-ribbon="true"
      data-request-ribbon="true"
      onFocus={layout.onFocus}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        restoreFocusBeforeRequest()
      }}
    >
      <DockedCardHeader className="-mx-4 px-4 pt-2.5 pb-0.5 chat-short:pt-1.5" layout={layout}>
        <RibbonKind lock queuedCount={queuedCount} requester={NOTE_APPROVAL_REQUESTER} />
      </DockedCardHeader>
      <div
        // As the authorization row: the note on the left and the decisions to its right, wrapping
        // under it where the row is narrow; pinned, the card is a column and its children join it.
        className={layout.pinned ? 'contents' : 'flex flex-wrap items-end gap-x-3 gap-y-2'}
      >
        <div className="min-w-56 flex-1">
          <p
            {...{ [DOCKED_CARD_TITLE_ATTRIBUTE]: '' }}
            className="text-xs font-medium text-text-primary"
            id={titleId}
            tabIndex={-1}
          >
            {title}
          </p>
          <NoteText
            busy={response.busy}
            draft={draft}
            editing={editing}
            text={note.text}
            onDraft={setDraft}
          />
          <NoteDetails details={note.details} />
          {note.replaces?.length ? <ReplacedNotes texts={note.replaces} /> : null}
          <p className="mt-0.5 text-xs text-text-muted wrap-anywhere">{reason}</p>
        </div>
        {layout.pinned && displayError ? <NoteApprovalError message={displayError} /> : null}
        <DockedCardActions
          className={cn('gap-2', layout.pinned ? 'order-last mt-2' : 'ml-auto')}
          layout={layout}
        >
          <Button
            disabled={response.busy}
            onClick={() => response.submit({ kind: 'confirm', accepted: false })}
            size="xs"
            variant="ghost"
          >
            {labels.decline}
          </Button>
          {note.change === 'save' ? (
            <Button
              aria-pressed={editing}
              disabled={response.busy}
              onClick={() => setEditing((open) => !open)}
              size="xs"
            >
              {editing ? 'Done editing' : 'Edit…'}
            </Button>
          ) : null}
          <Button
            disabled={response.busy || edited.length === 0}
            onClick={approve}
            size="xs"
            variant="accent"
          >
            {labels.approve}
          </Button>
        </DockedCardActions>
      </div>
      {!layout.pinned && displayError ? <NoteApprovalError message={displayError} /> : null}
    </section>
  )
}

import { useId, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { Textarea } from '@/shared/ui/Textarea'
import type { NoteLengthLimits, ReviewDraft } from './use-memory-import'

const TEXT_ROWS = 2
const DETAILS_ROWS = 4

function secretsRemoved(count: number) {
  return `${String(count)} ${count === 1 ? 'secret' : 'secrets'} removed`
}

/** The quiet facts under a draft: already there, shortened, secrets removed, or why it cannot be imported. */
function DraftTags(props: { readonly draft: ReviewDraft }) {
  const { draft } = props
  const tags = [
    draft.alreadyThere ? 'Already in your notes' : null,
    draft.shortened ? 'Shortened, the whole entry is in its details' : null,
    draft.removedSecrets?.length ? secretsRemoved(draft.removedSecrets.length) : null,
  ].filter((tag) => tag !== null)
  return (
    <>
      {tags.length > 0 ? <p className="text-xs text-text-tertiary">{tags.join(' · ')}</p> : null}
      {draft.refused ? <p className="text-xs text-error-text">{draft.refused}</p> : null}
    </>
  )
}

function fieldText(form: FormData, name: string) {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

/** The draft's text and details, edited in place; nothing is saved until Import. */
function DraftEditor(props: {
  readonly draft: ReviewDraft
  readonly limits: NoteLengthLimits
  readonly onDone: (edit: { readonly text: string; readonly details: string }) => void
  readonly onCancel: () => void
}) {
  const ids = { text: useId(), details: useId() }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        props.onDone({ text: fieldText(form, 'text'), details: fieldText(form, 'details') })
      }}
    >
      <label htmlFor={ids.text} className="text-xs font-medium text-text-primary">
        Note
      </label>
      <Textarea
        id={ids.text}
        name="text"
        rows={TEXT_ROWS}
        maxLength={props.limits.text}
        defaultValue={props.draft.text}
        required
      />
      <label htmlFor={ids.details} className="text-xs font-medium text-text-primary">
        Details <span className="font-normal text-text-tertiary">(optional)</span>
      </label>
      <Textarea
        id={ids.details}
        name="details"
        rows={DETAILS_ROWS}
        maxLength={props.limits.details}
        defaultValue={props.draft.details ?? ''}
      />
      <div className="flex gap-2">
        <Button type="submit" size="xs" variant="accent">
          Done
        </Button>
        <Button size="xs" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function DraftRow(props: {
  readonly draft: ReviewDraft
  readonly limits: NoteLengthLimits
  readonly onToggle: () => void
  readonly onEdit: (edit: { readonly text: string; readonly details: string }) => void
}) {
  const { draft } = props
  const [editing, setEditing] = useState(false)
  // The editor takes the Edit button's place and gives it back, so its closing returns focus there.
  const focusEditButton = useRef(false)
  const closeEditor = () => {
    focusEditButton.current = true
    setEditing(false)
  }
  if (editing) {
    return (
      <li className="rounded-md border border-border p-3">
        <DraftEditor
          draft={draft}
          limits={props.limits}
          onDone={(edit) => {
            props.onEdit(edit)
            closeEditor()
          }}
          onCancel={closeEditor}
        />
      </li>
    )
  }
  return (
    <li className="flex items-start gap-3 rounded-md border border-border p-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Checkbox
          checked={draft.ticked}
          disabled={draft.refused !== undefined}
          onChange={props.onToggle}
          label={<span className="text-xs text-text-primary">{draft.text}</span>}
          labelClassName="items-start"
        />
        {draft.details ? (
          <p className="ml-5.5 line-clamp-3 text-xs whitespace-pre-line text-text-tertiary">
            {draft.details}
          </p>
        ) : null}
        <div className="ml-5.5">
          <DraftTags draft={draft} />
        </div>
      </div>
      {draft.refused === undefined ? (
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Edit “${draft.text}”`}
          ref={(button) => {
            if (button !== null && focusEditButton.current) {
              focusEditButton.current = false
              button.focus()
            }
          }}
          onClick={() => setEditing(true)}
        >
          Edit
        </Button>
      ) : null}
    </li>
  )
}

/** Every draft note of the file with its tick box and Edit. */
export function MemoryImportReview(props: {
  readonly origin: string
  readonly drafts: readonly ReviewDraft[]
  readonly limits: NoteLengthLimits
  readonly onToggle: (key: number) => void
  readonly onEdit: (key: number, edit: { readonly text: string; readonly details: string }) => void
}) {
  if (props.drafts.length === 0) {
    return (
      <p className="mt-3 text-xs text-text-secondary">{props.origin} holds no notes to import.</p>
    )
  }
  return (
    <ul aria-label="Notes to import" className="mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto">
      {props.drafts.map((draft) => (
        <DraftRow
          key={draft.key}
          draft={draft}
          limits={props.limits}
          onToggle={() => props.onToggle(draft.key)}
          onEdit={(edit) => props.onEdit(draft.key, edit)}
        />
      ))}
    </ul>
  )
}

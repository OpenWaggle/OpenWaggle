import type { MemoryNoteUntilEdit, MemoryNoteView } from '@shared/types/memory-notes-page'
import { useId, useRef } from 'react'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import { untilInputValue } from './memory-notes-format'

/** A note's one line is kept short so the always-loaded list stays small (#622 decision 16). */
const NOTE_TEXT_MAX_LENGTH = 300
const NOTE_DETAILS_MAX_LENGTH = 4000
const TEXT_ROWS = 2

export interface MemoryNoteDraft {
  readonly text: string
  readonly details: string
  readonly until: MemoryNoteUntilEdit
}

function untilEdit(initial: string, value: string) {
  if (value === initial) return { kind: 'keep' } satisfies MemoryNoteUntilEdit
  if (value === '') return { kind: 'clear' } satisfies MemoryNoteUntilEdit
  return { kind: 'set', value } satisfies MemoryNoteUntilEdit
}

function fieldText(form: FormData, name: string) {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

/**
 * Edits a note's text, details and end date in place. The fields start from the note and are
 * read when the form is saved; the Session Host checks them as it checks the agent's.
 */
export function MemoryNoteEditor(props: {
  readonly note: MemoryNoteView
  readonly busy: boolean
  readonly onSave: (draft: MemoryNoteDraft) => void
  readonly onCancel: () => void
}) {
  const initialUntil = untilInputValue(props.note.expiresAt)
  const untilInput = useRef<HTMLInputElement>(null)
  const ids = { text: useId(), details: useId(), until: useId() }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        props.onSave({
          text: fieldText(form, 'text'),
          details: fieldText(form, 'details'),
          until: untilEdit(initialUntil, fieldText(form, 'until')),
        })
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') props.onCancel()
      }}
    >
      <label htmlFor={ids.text} className="text-xs font-medium text-text-primary">
        Note
      </label>
      <Textarea
        id={ids.text}
        name="text"
        rows={TEXT_ROWS}
        maxLength={NOTE_TEXT_MAX_LENGTH}
        defaultValue={props.note.text}
        required
      />
      <label htmlFor={ids.details} className="text-xs font-medium text-text-primary">
        Details <span className="font-normal text-text-tertiary">(optional)</span>
      </label>
      <Textarea
        id={ids.details}
        name="details"
        rows={TEXT_ROWS}
        maxLength={NOTE_DETAILS_MAX_LENGTH}
        defaultValue={props.note.details ?? ''}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={ids.until} className="text-xs font-medium text-text-primary">
          Until
        </label>
        <div className="w-44">
          <TextInput
            ref={untilInput}
            id={ids.until}
            name="until"
            type="date"
            inputSize="sm"
            defaultValue={initialUntil}
          />
        </div>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            if (untilInput.current) untilInput.current.value = ''
          }}
        >
          No end date
        </Button>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="xs" variant="accent" disabled={props.busy}>
          Save
        </Button>
        <Button size="xs" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

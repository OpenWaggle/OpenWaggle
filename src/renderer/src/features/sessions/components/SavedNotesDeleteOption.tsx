import type { SessionSavedNote } from '@shared/types/memory'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import {
  type DeletedSessionsSubject,
  deleteSavedNotesLabel,
  savedNotesStaySentence,
} from '../lib/session-deletion-copy'

interface SavedNotesDeleteOptionProps {
  /** At least one: a Session that saved none gets no option. */
  readonly notes: readonly SessionSavedNote[]
  readonly subject: DeletedSessionsSubject
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
}

/**
 * The delete confirmation's option to delete the notes the Session saved too, off by default
 * (#622 decision 9): unticked, they stay and keep loading. Show notes lists them first, so the
 * person can see what goes before ticking it.
 */
export function SavedNotesDeleteOption({
  notes,
  subject,
  checked,
  onCheckedChange,
}: SavedNotesDeleteOptionProps) {
  const listId = useId()
  const [listOpen, setListOpen] = useState(false)

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border-light bg-bg px-3 py-2.5">
      <Checkbox
        checked={checked}
        onChange={(event) => onCheckedChange(event.target.checked)}
        label={deleteSavedNotesLabel(notes.length, subject)}
        className="mt-0.75"
        labelClassName="items-start text-xs leading-5 text-text-primary"
      />
      <div className="flex flex-col gap-1 pl-5.5">
        <Button
          type="button"
          variant="unstyled"
          aria-expanded={listOpen}
          aria-controls={listId}
          className="w-fit text-xs text-text-secondary underline decoration-border underline-offset-2 hover:text-text-primary"
          onClick={() => setListOpen((open) => !open)}
        >
          {listOpen ? 'Hide notes' : 'Show notes'}
        </Button>
        {listOpen ? (
          <ul
            id={listId}
            className="list-disc space-y-0.5 pl-4 text-xs leading-5 text-text-secondary"
          >
            {notes.map((note) => (
              <li key={`${note.scope}:${note.noteId}`} className="break-words">
                {note.text}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs leading-5 text-text-muted">{savedNotesStaySentence(notes)}</p>
      </div>
    </div>
  )
}

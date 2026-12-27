/** An edit of a note on the Memory page: the note as the person left it, checked before it is saved. */
import { matchBy } from '@openwaggle/ts-match'
import type { MemoryNotesCommand, MemoryNoteUntilEdit } from '@shared/types/memory-notes-page'
import { type Note, normalizeNoteDetails, normalizeNoteText } from '../../domain/memory/note'
import { parseNoteUntil } from '../../domain/memory/note-arguments'
import { NOTE_UNTIL_REFUSED_MESSAGE } from './notes-management-messages'

function untilOf(note: Note, until: MemoryNoteUntilEdit, now: number) {
  return matchBy(until, 'kind')
    .with('keep', () => ({ ok: true, value: note.expiresAt }) as const)
    .with('clear', () => ({ ok: true, value: undefined }) as const)
    .with('set', ({ value }) => {
      const parsed = parseNoteUntil(value, now)
      return parsed.ok ? parsed : ({ ok: false, reason: NOTE_UNTIL_REFUSED_MESSAGE } as const)
    })
    .exhaustive()
}

/** The note as the person edited it, or why it cannot be saved. */
export function editedNote(
  note: Note,
  command: Extract<MemoryNotesCommand, { operation: 'edit' }>,
  now: number,
) {
  const text = normalizeNoteText(command.text)
  if (!text.ok) return { ok: false, reason: text.reason } as const
  const details = normalizeNoteDetails(command.details)
  if (!details.ok) return { ok: false, reason: details.reason } as const
  const until = untilOf(note, command.until, now)
  if (!until.ok) return { ok: false, reason: until.reason } as const
  const unchanged =
    text.text === note.text && details.text === note.details && until.value === note.expiresAt
  // Spread, so fields this code does not know, such as the person's confirmation, stay.
  const { details: _oldDetails, expiresAt: _oldExpiry, ...kept } = note
  const next: Note = {
    ...kept,
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
    ...(until.value === undefined ? {} : { expiresAt: until.value }),
    updatedAt: now,
    generatedBy: 'user',
  }
  return { ok: true, unchanged, note: next } as const
}

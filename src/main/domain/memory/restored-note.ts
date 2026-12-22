/**
 * A note record that comes back from the window to be saved again: the notes page's Undo of a
 * delete, and a conversation row's Undo or Restore (#622 decisions 20 and 23). The record is the
 * window's copy, so it is checked like any note before it is written: a valid ID, and text and
 * details as `save_note` would keep them.
 */
import type { NoteRecord } from '@shared/types/memory'
import { type Note, NoteId, normalizeNoteDetails, normalizeNoteText } from './note'
import { isNoteReference } from './note-provider-ids'

/** The note to save again, or null when the record is not one that could have been saved. */
export function restoredNote(record: NoteRecord) {
  // A shortened copy lost the rest of the provider's note and must never be written back (ADR 0097).
  if (record.shortened === true) return null
  if (!isNoteReference(record.id)) return null
  const text = normalizeNoteText(record.text)
  const details = normalizeNoteDetails(record.details)
  if (!text.ok || !details.ok) return null
  const { details: _details, ...rest } = record
  const note: Note = {
    ...rest,
    id: NoteId(record.id),
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
  }
  return note
}

/**
 * Whether the scope already holds `note` with the same text and details: an earlier write that
 * stopped partway wrote it, so writing the notes again skips it.
 */
export function alreadyRestored(current: ReadonlyMap<string, Note>, note: Note) {
  const held = current.get(note.id)
  return held !== undefined && held.text === note.text && held.details === note.details
}

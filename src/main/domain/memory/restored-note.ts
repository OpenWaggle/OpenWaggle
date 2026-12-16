/**
 * A note record that comes back from the window to be saved again: the notes page's Undo of a
 * delete, and a conversation row's Undo or Restore (#622 decisions 20 and 23). The record is the
 * window's copy, so it is checked like any note before it is written: a valid ID, and text and
 * details as `save_note` would keep them.
 */
import type { NoteRecord } from '@shared/types/memory'
import { isNoteId, type Note, NoteId, normalizeNoteDetails, normalizeNoteText } from './note'

/** The note to save again, or null when the record is not one that could have been saved. */
export function restoredNote(record: NoteRecord) {
  if (!isNoteId(record.id)) return null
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

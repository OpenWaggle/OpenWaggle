/**
 * Undo and Restore of a `save_note` change from its row in the conversation (#622 decisions 2 and
 * 23). The row's result holds every note the change wrote or took away, so Undo writes the old
 * notes back from it and Restore makes the change again. Neither touches notes that changed since
 * in another Session or in Settings: the state says so and the row shows it quietly. A note a later
 * correction replaced is gone for that reason, not undone, so its row offers no Restore.
 */
import type { NoteChange, NoteChangeState, NoteRecord } from '@shared/types/memory'
import { isNoteId, type Note } from './note'
import { restoredNote } from './restored-note'

/** The notes a change wrote and the ones it took away, by what the row recorded of them. */
function sidesOf(change: NoteChange) {
  if (change.kind === 'removed') return { wrote: [], tookAway: change.notes }
  return {
    wrote: [{ id: change.noteId, text: change.text }],
    tookAway: change.replaced ?? [],
  }
}

type CurrentNotes = ReadonlyMap<string, Pick<Note, 'text'>>

function holds(current: CurrentNotes, note: Pick<NoteRecord, 'id' | 'text'>) {
  return current.get(note.id)?.text === note.text
}

function lacks(current: CurrentNotes, note: Pick<NoteRecord, 'id'>) {
  return !current.has(note.id)
}

/**
 * An Undo that stopped partway: the notes the change wrote are gone, and some of those it took
 * away are back as they were while the others are still gone. Only that Undo brings a note back
 * with its ID, so no change elsewhere leaves the notes like this.
 */
function partlyUndone(
  current: CurrentNotes,
  wrote: readonly Pick<NoteRecord, 'id'>[],
  tookAway: readonly Pick<NoteRecord, 'id' | 'text'>[],
) {
  return (
    wrote.every((note) => lacks(current, note)) &&
    tookAway.every((note) => holds(current, note) || lacks(current, note)) &&
    tookAway.some((note) => holds(current, note)) &&
    tookAway.some((note) => lacks(current, note))
  )
}

/**
 * Where the change stands against the notes the scope holds now, by ID and text: `applied` while
 * its notes are as it left them, or while an Undo that stopped partway is left to finish;
 * `replaced` when a later correction replaced every note it wrote (`replacedIds`, the notes
 * corrections took away and nothing saved again) and none it took away is back; `undone` while
 * the notes are as they were before it; `changed` otherwise.
 */
export function noteChangeState(
  change: NoteChange,
  current: CurrentNotes,
  replacedIds: ReadonlySet<string> = new Set(),
) {
  const { wrote, tookAway } = sidesOf(change)
  const applied =
    wrote.every((note) => holds(current, note)) && tookAway.every((note) => lacks(current, note))
  const replaced =
    wrote.length > 0 &&
    wrote.every((note) => lacks(current, note) && replacedIds.has(note.id)) &&
    tookAway.every((note) => lacks(current, note))
  const undone =
    wrote.every((note) => lacks(current, note)) && tookAway.every((note) => holds(current, note))
  const state: Exclude<NoteChangeState, 'unavailable'> = applied
    ? 'applied'
    : replaced
      ? 'replaced'
      : undone
        ? 'undone'
        : partlyUndone(current, wrote, tookAway)
          ? 'applied'
          : 'changed'
  return state
}

/** The IDs of the notes a change wrote, which a later correction may have replaced. */
export function noteChangeWrittenIds(change: NoteChange) {
  return sidesOf(change).wrote.map((note) => note.id)
}

/** The notes to save, in order, and the IDs to remove with the first save (or alone). */
export interface NoteChangeWrites {
  readonly save: readonly Note[]
  readonly remove: readonly Note['id'][]
}

/** The window sent these records, so each is checked as a note before it is written again. */
function notesFromRecords(records: readonly NoteRecord[]) {
  const notes = records.map(restoredNote)
  return notes.every((note) => note !== null) ? notes : null
}

function idsOf(notes: readonly Pick<NoteRecord, 'id'>[]) {
  const ids = notes.map((note) => note.id)
  return ids.every(isNoteId) ? ids : null
}

/** The notes Restore saves again: the one a save wrote, recorded whole; none for a removal. */
function restoredNotes(change: NoteChange) {
  if (change.kind === 'removed') return []
  const { note } = change
  return note?.id === change.noteId ? notesFromRecords([note]) : null
}

/**
 * The writes that undo or restore a change, or null when the row cannot: a save recorded before
 * results kept the whole note has nothing to restore it from, and a malformed ID, or text or
 * details `save_note` would refuse, is never written.
 */
export function noteChangeWrites(change: NoteChange, action: 'undo' | 'restore') {
  const { wrote, tookAway } = sidesOf(change)
  const save = action === 'undo' ? notesFromRecords(tookAway) : restoredNotes(change)
  const remove = idsOf(action === 'undo' ? wrote : tookAway)
  if (save === null || remove === null) return null
  const writes: NoteChangeWrites = { save, remove }
  return writes
}

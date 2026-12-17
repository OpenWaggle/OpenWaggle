import { isNoteExpired, type Note } from './note'

/**
 * The notes that may open a Session, be found by `search_notes` and count against the
 * always-loaded limit: every note whose `x-openwaggle-expires` has not passed at `now` (#622
 * decision 23). Each of those uses filters through this one place.
 */
export function notesInEffect<T extends Pick<Note, 'expiresAt'>>(notes: readonly T[], now: number) {
  return notes.filter((note) => !isNoteExpired(note, now))
}

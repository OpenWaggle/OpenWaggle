/**
 * The two ways a save changes notes besides adding one (#622 decision 23): an expiry the agent
 * gives with `until`, and the notes a save replaces or removes with `replaces`.
 */
import type { NoteRecord } from '@shared/types/memory'
import { type Note, NoteId, normalizeNoteDetails, normalizeNoteText } from './note'
import { isNoteReference } from './note-provider-ids'

type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
/** More would be a clean-up, which belongs on the notes page rather than in one tool call. */
export const NOTE_REPLACES_MAX = 20

function refused(reason: string) {
  const result: { readonly ok: false; readonly reason: string } = { ok: false, reason }
  return result
}

function accepted<T>(value: T) {
  const result: Checked<T> = { ok: true, value }
  return result
}

/** The start of the day after a calendar date in the Host's time zone, or null for no such date. */
function endOfLocalDay(match: RegExpExecArray) {
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const monthIndex = Number(monthText) - 1
  const day = Number(dayText)
  const date = new Date(year, monthIndex, day)
  const exists =
    date.getFullYear() === year && date.getMonth() === monthIndex && date.getDate() === day
  return exists ? new Date(year, monthIndex, day + 1).getTime() : null
}

function untilInstant(raw: string) {
  const dateOnly = DATE_ONLY_PATTERN.exec(raw)
  if (dateOnly) return endOfLocalDay(dateOnly)
  if (!DATE_TIME_PATTERN.test(raw)) return null
  const instant = Date.parse(raw)
  return Number.isFinite(instant) ? instant : null
}

/**
 * When a note given `until` expires: a date (YYYY-MM-DD) keeps it through that whole day in the
 * Host's time zone; a date and time (ISO 8601) ends it at that instant. A time already past is
 * refused, as the note would never load.
 */
export function parseNoteUntil(raw: string, now: number) {
  const trimmed = raw.trim()
  const instant = untilInstant(trimmed)
  if (instant === null) {
    return refused(
      `"until" must be a date (2026-12-31) or a date and time (2026-12-31T18:00), not ${JSON.stringify(raw)}.`,
    )
  }
  if (instant <= now) {
    return refused(`"until" ${trimmed} is already past; leave it out, or give a later date.`)
  }
  return accepted(instant)
}

/** The note IDs a save names in `replaces`, each once, or why they cannot be used. */
export function normalizeReplacedNoteIds(raw: readonly string[]) {
  const ids = [...new Set(raw.map((id) => id.trim()))]
  const invalid = ids.filter((id) => !isNoteReference(id))
  if (invalid.length > 0) {
    return refused(
      `${invalid.map((id) => JSON.stringify(id)).join(', ')} ${invalid.length === 1 ? 'is not a note ID' : 'are not note IDs'}; note IDs look like n_01kcm3x5r0a1b2c3d4e5f6g7h8.`,
    )
  }
  if (ids.length > NOTE_REPLACES_MAX) {
    return refused(
      `"replaces" names ${ids.length} notes; one save replaces at most ${NOTE_REPLACES_MAX}.`,
    )
  }
  return accepted(ids.filter(isNoteReference))
}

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

export function alreadyRestored(current: ReadonlyMap<string, Note>, note: Note) {
  const held = current.get(note.id)
  return held !== undefined && held.text === note.text && held.details === note.details
}

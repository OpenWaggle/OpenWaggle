/**
 * An imported entry as a draft note (#622 slice 16, maintainer decisions 2026-12-18 Q20 and Q22):
 * one line within the note limits, the rest of the entry in its details, and the heading it was
 * under as a closing `Section: …` line. Where it came from is the note's own `importedFrom`, not a
 * line of its details. The key compares note texts for duplicates.
 */
import { NOTE_DETAILS_MAX_LENGTH, NOTE_TEXT_MAX_LENGTH, noteTextAsOneLine } from './note'
import type { ImportedEntry } from './note-import-entries'

export interface ImportedNoteDraft {
  readonly text: string
  readonly details?: string
  /** The text is shorter than the entry; the details hold the whole entry. */
  readonly shortened: boolean
}

const ELLIPSIS = '…'
const FIRST_SENTENCE = /^.+?[.!?](?=\s|$)/u
const DETAILS_SEPARATOR = '\n\n'

/** A line of at most the note limit: the first sentence, or cut at a word with an ellipsis. */
function shortLine(line: string) {
  if (line.length <= NOTE_TEXT_MAX_LENGTH) return line
  const sentence = FIRST_SENTENCE.exec(line)?.[0]
  if (sentence !== undefined && sentence.length <= NOTE_TEXT_MAX_LENGTH) return sentence
  const room = line.slice(0, NOTE_TEXT_MAX_LENGTH - ELLIPSIS.length)
  const lastSpace = room.lastIndexOf(' ')
  return `${(lastSpace > 0 ? room.slice(0, lastSpace) : room).trimEnd()}${ELLIPSIS}`
}

function sectionLine(entry: ImportedEntry) {
  return entry.section === undefined ? undefined : `Section: ${entry.section}`
}

/** The whole entry, cut to leave room for the section line within the details limit. */
function detailsOf(body: string, section: string | undefined) {
  if (section === undefined) return fitted(body, NOTE_DETAILS_MAX_LENGTH)
  const room = NOTE_DETAILS_MAX_LENGTH - section.length - DETAILS_SEPARATOR.length
  return `${fitted(body, room)}${DETAILS_SEPARATOR}${section}`
}

function fitted(text: string, room: number) {
  return text.length <= room ? text : `${text.slice(0, room - ELLIPSIS.length)}${ELLIPSIS}`
}

/** `entry` as a note: its first line (shortened to fit) as the text. */
export function importedNoteDraft(entry: ImportedEntry) {
  const body = entry.body.trim()
  const firstLine = noteTextAsOneLine(body.split('\n')[0] ?? '')
  const text = shortLine(firstLine)
  const shortened = text !== noteTextAsOneLine(body)
  const section = sectionLine(entry)
  const details = shortened ? detailsOf(body, section) : section
  const draft: ImportedNoteDraft = {
    text,
    ...(details === undefined ? {} : { details }),
    shortened,
  }
  return draft
}

const CURLY_SINGLE = /[‘’‚‛]/gu
const CURLY_DOUBLE = /[“”„‟]/gu
const CLOSING_PUNCTUATION = /[\s.!;:,]+$/u

/**
 * A note's text for comparing with others: case, spacing, curly quotes, compatibility characters
 * and a closing full stop ignored, so "Prefers tabs." matches "prefers  tabs".
 */
export function importedNoteKey(text: string) {
  return noteTextAsOneLine(text)
    .normalize('NFKC')
    .replace(CURLY_SINGLE, "'")
    .replace(CURLY_DOUBLE, '"')
    .replace(CLOSING_PUNCTUATION, '')
    .toLowerCase()
}

/**
 * One of the agent's own pages in the vault, laid out for Obsidian (#622 decision 24, amended
 * 2026-12-18): the note's text is the page's first line and its details follow after a blank
 * line, so the page reads as the note. The header holds flat `memory-*` properties, short enough
 * that Obsidian's Properties labels tell them apart, and nothing nested:
 *
 * - `memory-id`, which marks the page as the agent's inside its folder;
 * - `memory-saved`, when the note was last saved, and `memory-created` only when it was made in
 *   another minute;
 * - `memory-author: user` only for a note the person wrote in Settings;
 * - `memory-confirmed` and `memory-expires` only when set, `memory-source` (the Session it was
 *   saved from) and `memory-environment`;
 * - `memory-imported-from`, the other tool's file, only for a note the person imported;
 * - `openwaggle: always` when the note is pinned.
 *
 * Times are local `YYYY-MM-DDTHH:mm`, the one form Obsidian infers as a date and time, so a page
 * keeps them to the minute. Pages written before carry Comb's header (ADR 0085) and still read
 * (`readNoteFields`); a rewrite writes this layout and keeps every key the person or Obsidian
 * added. Comb's own files keep Comb's layout.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import { isNoteId, type Note, noteTextAsOneLine } from '../../domain/memory/note'
import { editFrontmatter, type FrontmatterEdit, scalarText } from './comb-frontmatter-edit'
import { type CombFileReading, retiredByStatus, splitFrontmatter } from './comb-note-file'
import { ALWAYS, LOAD_PROPERTY, pinEdit } from './vault-page-pin'

export const AGENT_PAGE_ID = 'memory-id'
const SAVED = 'memory-saved'
const CREATED = 'memory-created'
const AUTHOR = 'memory-author'
const CONFIRMED = 'memory-confirmed'
const EXPIRES = 'memory-expires'
const SOURCE = 'memory-source'
const IMPORTED_FROM = 'memory-imported-from'
const ENVIRONMENT = 'memory-environment'
const USER_AUTHOR = 'user'
const TIME_KEYS = [SAVED, CREATED, CONFIRMED, EXPIRES] as const
const TEXT_KEYS = [AGENT_PAGE_ID, AUTHOR, SOURCE, IMPORTED_FROM, ENVIRONMENT, ...TIME_KEYS] as const
type TextKey = (typeof TEXT_KEYS)[number]
/** The earlier layout's keys, Comb's, which a rewrite removes. */
const EARLIER_KEYS = [
  'type',
  'description',
  'generated',
  'verified',
  'x-openwaggle-id',
  'x-openwaggle-load',
  'x-openwaggle-expires',
  'x-openwaggle-source-session',
  'x-openwaggle-imported-from',
  'x-openwaggle-environment',
  'x-openwaggle-created',
]
const FENCE = '---'
const MINUTE_MS = 60_000
const DATE_PART_WIDTH = 2
const YEAR_WIDTH = 4

function minuteOf(time: number) {
  return Math.floor(time / MINUTE_MS)
}

function twoDigits(value: number) {
  return String(value).padStart(DATE_PART_WIDTH, '0')
}

/** `time` as local `YYYY-MM-DDTHH:mm`, which Obsidian shows as a date and time. */
function pageTime(time: number) {
  const date = new Date(time)
  const day = `${String(date.getFullYear()).padStart(YEAR_WIDTH, '0')}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`
  return `${day}T${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
}

/** Whether a written time is `time` to the minute; it keeps its own form when it is. */
function sameMinute(time: number) {
  return (existing: unknown) =>
    typeof existing === 'string' && minuteOf(Date.parse(existing)) === minuteOf(time)
}

function createdApart(note: Note) {
  return minuteOf(note.createdAt) !== minuteOf(note.updatedAt)
}

function propertiesOf(note: Note) {
  const properties: Record<string, string> = { [AGENT_PAGE_ID]: note.id }
  if (note.load === 'always') properties[LOAD_PROPERTY] = ALWAYS
  properties[SAVED] = pageTime(note.updatedAt)
  if (createdApart(note)) properties[CREATED] = pageTime(note.createdAt)
  if (note.generatedBy === 'user') properties[AUTHOR] = USER_AUTHOR
  if (note.confirmedByUserAt !== undefined) {
    properties[CONFIRMED] = pageTime(note.confirmedByUserAt)
  }
  if (note.expiresAt !== undefined) properties[EXPIRES] = pageTime(note.expiresAt)
  if (note.sourceSessionId !== undefined) properties[SOURCE] = note.sourceSessionId
  if (note.importedFrom !== undefined) properties[IMPORTED_FROM] = note.importedFrom
  properties[ENVIRONMENT] = note.environmentId
  return properties
}

function bodyOf(note: Note) {
  return note.details === undefined ? `${note.text}\n` : `${note.text}\n\n${note.details}\n`
}

/** A new page for the agent's note. */
export function serializeAgentPage(note: Note) {
  const yaml = Object.entries(propertiesOf(note))
    .map(([key, value]) => `${key}: ${scalarText(value)}\n`)
    .join('')
  return `${FENCE}\n${yaml}${FENCE}\n${bodyOf(note)}`
}

function timeEdit(key: string, time: number | undefined) {
  const edit: FrontmatterEdit =
    time === undefined
      ? { path: [key] }
      : { path: [key], value: pageTime(time), same: sameMinute(time) }
  return edit
}

function textEdit(key: string, value: string | undefined) {
  const edit: FrontmatterEdit = value === undefined ? { path: [key] } : { path: [key], value }
  return edit
}

/**
 * The agent's page after `note` replaced the one it held, in this layout whichever it had: the
 * earlier layout's keys go, every key the person or Obsidian added stays as written.
 */
export function rewriteAgentPage(content: string, note: Note) {
  const parts = splitFrontmatter(content)
  if (!parts) return serializeAgentPage(note)
  const edits: FrontmatterEdit[] = [
    ...EARLIER_KEYS.map((key) => textEdit(key, undefined)),
    textEdit(AGENT_PAGE_ID, note.id),
    pinEdit(note.load === 'always'),
    timeEdit(SAVED, note.updatedAt),
    timeEdit(CREATED, createdApart(note) ? note.createdAt : undefined),
    textEdit(AUTHOR, note.generatedBy === 'user' ? USER_AUTHOR : undefined),
    timeEdit(CONFIRMED, note.confirmedByUserAt),
    timeEdit(EXPIRES, note.expiresAt),
    textEdit(SOURCE, note.sourceSessionId),
    textEdit(IMPORTED_FROM, note.importedFrom),
    textEdit(ENVIRONMENT, note.environmentId),
  ]
  const yaml = editFrontmatter(parts.yaml, edits)
  return `${FENCE}\n${yaml}${yaml.endsWith('\n') ? '' : '\n'}${FENCE}\n${bodyOf(note)}`
}

function unreadable(reason: string) {
  const reading: CombFileReading = { kind: 'unreadable', reason }
  return reading
}

/**
 * The page's properties of this layout that are set, as text: a null value or an empty string is
 * the same as an absent key, as OKF §11.2 says. Why one is not text, when one is not.
 */
function fieldsOf(header: unknown) {
  if (typeof header !== 'object' || header === null) {
    return { reason: 'The header is not a list of properties' } as const
  }
  const fields: Partial<Record<TextKey, string>> = {}
  for (const key of TEXT_KEYS) {
    const value: unknown = Reflect.get(header, key)
    if (value === undefined || value === null || value === '') continue
    if (typeof value !== 'string') return { reason: `${key} is not text` } as const
    fields[key] = value
  }
  const status: unknown = Reflect.get(header, 'status')
  return { fields, status } as const
}

/** The page's times that are set, or why one is not a time. */
function timesOf(fields: Partial<Record<TextKey, string>>) {
  const times: Partial<Record<(typeof TIME_KEYS)[number], number>> = {}
  for (const key of TIME_KEYS) {
    const value = fields[key]
    if (value === undefined) continue
    const time = Date.parse(value)
    // An expiry it cannot read is never taken as "does not expire".
    if (!Number.isFinite(time)) {
      return { reason: `${key} ${JSON.stringify(value)} is not a time` } as const
    }
    times[key] = time
  }
  return { times } as const
}

/** The page's text split into the note's one line and its details. */
function textOf(body: string) {
  const end = body.indexOf('\n')
  const text = noteTextAsOneLine(end === -1 ? body : body.slice(0, end))
  const details = end === -1 ? '' : body.slice(end + 1).trim()
  return { text, details }
}

/**
 * The agent's note from a page in this layout: frontmatter `value`, `body` the text after the
 * header and `load` the kind its `openwaggle` property gives. `unreadable` when the ID, a time or
 * the first line is missing or wrong, so the page reads as the user's.
 */
export function readAgentPage(value: unknown, body: string, load: NoteLoadKind) {
  const read = fieldsOf(value)
  if ('reason' in read) return unreadable(read.reason)
  const { fields } = read
  const id = fields[AGENT_PAGE_ID] ?? ''
  if (!isNoteId(id)) return unreadable(`${AGENT_PAGE_ID} ${JSON.stringify(id)} is not a note ID`)
  const timed = timesOf(fields)
  if ('reason' in timed) return unreadable(timed.reason)
  const { times } = timed
  const updatedAt = times[SAVED]
  if (updatedAt === undefined) return unreadable(`The page has no ${SAVED}`)
  const { text, details } = textOf(body)
  if (!text) return unreadable('The page has no text on its first line')
  const confirmedAt = times[CONFIRMED]
  const expiresAt = times[EXPIRES]
  const sourceSessionId = fields[SOURCE]
  const importedFrom = fields[IMPORTED_FROM]
  const note: Note = {
    id,
    environmentId: fields[ENVIRONMENT] ?? '',
    text,
    ...(details ? { details } : {}),
    load,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
    ...(importedFrom === undefined ? {} : { importedFrom }),
    createdAt: times[CREATED] ?? updatedAt,
    updatedAt,
    generatedBy: fields[AUTHOR] === USER_AUTHOR ? 'user' : 'agent',
    ...(confirmedAt === undefined ? {} : { confirmedByUserAt: confirmedAt }),
  }
  const reading: CombFileReading = { kind: 'note', note, retired: retiredByStatus(read.status) }
  return reading
}

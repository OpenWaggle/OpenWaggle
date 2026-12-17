/**
 * One Note as a Comb file: an Open Knowledge Format 0.3 concept (ADR 0085). The frontmatter holds
 * OKF's `type`, `description` (the note's one line), `generated`, `verified` once the user confirmed
 * the note, and OpenWaggle's own fields as flat `x-openwaggle-*` keys, which Obsidian shows as
 * properties. The body holds the details.
 *
 * Another tool, or the person in Obsidian, may add keys to a note. Comb keeps them when it
 * rewrites the file (§4.1) and changes only its own values. It reads OKF's `status`: a note that
 * is `deprecated`, or has a status outside OKF's list, is retired and never loads (§5.4). Comb
 * never writes `status`, `superseded_by` or `stale_after`; a stale note still loads, as stale
 * means "check again", not "no longer true" (§5.5).
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { parseDocument, stringify } from 'yaml'
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import type { NoteLoadKind } from '@shared/types/memory'
import {
  isNoteId,
  type Note,
  type NoteAuthor,
  type NoteId,
  noteTextAsOneLine,
} from '../../domain/memory/note'
import { editFrontmatter, type FrontmatterEdit } from './comb-frontmatter-edit'

export const COMB_NOTE_TYPE = 'Note'
const FRONTMATTER_FENCE = '---'
const AGENT_ACTOR = 'openwaggle/agent'
/** OKF §7: only a `human:` actor makes a concept human-written. */
const USER_ACTOR = 'human:user'
/** OKF §5.4: any other status value is not current. */
const CURRENT_STATUSES: ReadonlySet<unknown> = new Set(['stable', 'draft'])

function actorOf(author: NoteAuthor) {
  return author === 'user' ? USER_ACTOR : AGENT_ACTOR
}

function authorOf(actor: string) {
  const author: NoteAuthor = actor.startsWith('human:') ? 'user' : 'agent'
  return author
}

/** OKF §7: only a `human:` actor's confirmation is the user's. */
function userConfirmation(verified: { readonly by: string; readonly at: string } | undefined) {
  return verified !== undefined && authorOf(verified.by) === 'user' ? verified.at : undefined
}

function isoTime(time: number) {
  return new Date(time).toISOString()
}

function bodyOf(note: Note) {
  return note.details === undefined ? '' : `${note.details}\n`
}

/**
 * Where a file keeps a note's load kind: Comb's `x-openwaggle-load`, or the Vault provider's
 * `openwaggle: always` (#622 decision 24), as a frontmatter entry and as the edit that sets it.
 */
export interface NoteLoadField {
  readonly entry: (note: Note) => Readonly<Record<string, string>>
  readonly edit: (note: Note) => FrontmatterEdit
}

const COMB_LOAD_FIELD: NoteLoadField = {
  entry: (note) => ({ 'x-openwaggle-load': note.load }),
  edit: (note) => ({ path: ['x-openwaggle-load'], value: note.load }),
}

/** The file's text for a new note, frontmatter keys in a fixed order so a rewrite diffs small. */
export function serializeCombNote(note: Note) {
  return serializeNoteFile(note, COMB_LOAD_FIELD)
}

/** `serializeCombNote` with the load kind kept in `loadField`. */
export function serializeNoteFile(note: Note, loadField: NoteLoadField) {
  const frontmatter = {
    type: COMB_NOTE_TYPE,
    description: note.text,
    generated: { by: actorOf(note.generatedBy), at: isoTime(note.updatedAt) },
    ...(note.confirmedByUserAt === undefined
      ? {}
      : { verified: { by: USER_ACTOR, at: isoTime(note.confirmedByUserAt) } }),
    'x-openwaggle-id': note.id,
    ...loadField.entry(note),
    ...(note.expiresAt === undefined ? {} : { 'x-openwaggle-expires': isoTime(note.expiresAt) }),
    ...(note.sourceSessionId === undefined
      ? {}
      : { 'x-openwaggle-source-session': note.sourceSessionId }),
    'x-openwaggle-environment': note.environmentId,
    'x-openwaggle-created': isoTime(note.createdAt),
  }
  return `${FRONTMATTER_FENCE}\n${stringify(frontmatter, { lineWidth: 0 })}${FRONTMATTER_FENCE}\n${bodyOf(note)}`
}

function sameInstant(time: number) {
  return (existing: unknown) => typeof existing === 'string' && Date.parse(existing) === time
}

function optionalTimeEdit(key: string, time: number | undefined) {
  const edit: FrontmatterEdit =
    time === undefined
      ? { path: [key] }
      : { path: [key], value: isoTime(time), same: sameInstant(time) }
  return edit
}

/**
 * The file's text after `note` replaced the one `content` held: Comb's values change, the body
 * becomes the note's details, and every other key and value stays as written.
 */
export function rewriteCombNote(content: string, note: Note) {
  return rewriteNoteFile(content, note, COMB_LOAD_FIELD)
}

/** `rewriteCombNote` with the load kind kept in `loadField`. */
export function rewriteNoteFile(content: string, note: Note, loadField: NoteLoadField) {
  const parts = splitFrontmatter(content)
  if (!parts) return serializeNoteFile(note, loadField)
  const edits: FrontmatterEdit[] = [
    {
      path: ['description'],
      value: note.text,
      // A hand-written description that reads as this one line keeps its own form.
      same: (existing) => typeof existing === 'string' && noteTextAsOneLine(existing) === note.text,
    },
    {
      path: ['generated', 'by'],
      value: actorOf(note.generatedBy),
      same: (existing) => typeof existing === 'string' && authorOf(existing) === note.generatedBy,
    },
    {
      path: ['generated', 'at'],
      value: isoTime(note.updatedAt),
      same: sameInstant(note.updatedAt),
    },
    { path: ['x-openwaggle-id'], value: note.id },
    loadField.edit(note),
    optionalTimeEdit('x-openwaggle-expires', note.expiresAt),
    note.sourceSessionId === undefined
      ? { path: ['x-openwaggle-source-session'] }
      : { path: ['x-openwaggle-source-session'], value: note.sourceSessionId },
    { path: ['x-openwaggle-environment'], value: note.environmentId },
    optionalTimeEdit('x-openwaggle-created', note.createdAt),
  ]
  const yaml = withConfirmation(editFrontmatter(parts.yaml, edits), note)
  return `${FRONTMATTER_FENCE}\n${yaml}${yaml.endsWith('\n') ? '' : '\n'}${FRONTMATTER_FENCE}\n${bodyOf(note)}`
}

const isoTimeSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value: string) => Number.isFinite(Date.parse(value)) || 'Expected an ISO 8601 time',
    ),
  ),
)

const verifiedSchema = Schema.Struct({ by: Schema.String, at: isoTimeSchema })

const verifiedFrontmatterSchema = Schema.Struct({ verified: Schema.optionalKey(verifiedSchema) })

/** OKF's and OpenWaggle's fields of a note, wherever the file keeps its load kind. */
const noteFieldsSchema = Schema.Struct({
  description: Schema.String,
  generated: Schema.Struct({ by: Schema.String, at: isoTimeSchema }),
  verified: Schema.optionalKey(verifiedSchema),
  'x-openwaggle-id': Schema.String,
  'x-openwaggle-expires': Schema.optionalKey(Schema.NullOr(Schema.String)),
  'x-openwaggle-source-session': Schema.optionalKey(Schema.NullOr(Schema.String)),
  'x-openwaggle-environment': Schema.String,
  'x-openwaggle-created': isoTimeSchema,
  status: Schema.optionalKey(Schema.Unknown),
})

const combNoteFrontmatterSchema = Schema.Struct({
  ...noteFieldsSchema.fields,
  type: Schema.String,
  'x-openwaggle-load': Schema.Literals(NOTE_LOAD_KINDS),
})

/**
 * `yamlText` with OKF's `verified` saying the user confirmed `note` when they did. A note the user
 * has not confirmed loses only a `human:` confirmation; another actor's `verified` stays.
 */
function withConfirmation(yamlText: string, note: Note) {
  const parsed = frontmatterValue(yamlText)
  const verified = parsed.ok ? verifiedOf(parsed.value) : undefined
  if (note.confirmedByUserAt === undefined) {
    if (verified === undefined || authorOf(verified.by) !== 'user') return yamlText
    return editFrontmatter(yamlText, [{ path: ['verified'] }])
  }
  const at = isoTime(note.confirmedByUserAt)
  if (verified === undefined) {
    // A `verified` of another shape gives way to the user's.
    const rest = editFrontmatter(yamlText, [{ path: ['verified'] }])
    const block = stringify({ verified: { by: USER_ACTOR, at } }, { lineWidth: 0 })
    return `${rest}${rest.endsWith('\n') ? '' : '\n'}${block}`
  }
  return editFrontmatter(yamlText, [
    { path: ['verified', 'by'], value: USER_ACTOR },
    { path: ['verified', 'at'], value: at, same: sameInstant(note.confirmedByUserAt) },
  ])
}

function verifiedOf(value: unknown) {
  const decoded = safeDecodeUnknown(verifiedFrontmatterSchema, value)
  return decoded.success ? decoded.data.verified : undefined
}

/**
 * What a Markdown file in Comb's folder turned out to be: `note`, with `retired` for one OKF's
 * `status` takes out of current knowledge; `other`, Markdown that is not one of Comb's notes, such
 * as a README (OKF §3.2), skipped; or `unreadable`, which looks like a note but cannot be read, so
 * the caller logs why and skips it.
 */
export type CombFileReading =
  | { readonly kind: 'note'; readonly note: Note; readonly retired: boolean }
  | { readonly kind: 'other' }
  | { readonly kind: 'unreadable'; readonly reason: string }

const OTHER_FILE: CombFileReading = { kind: 'other' }

function unreadable(reason: string) {
  const reading: CombFileReading = { kind: 'unreadable', reason }
  return reading
}

/** The YAML between the fences, ending in a newline, and the body after them. */
export function splitFrontmatter(content: string) {
  const text = content.replace(/\r\n/g, '\n')
  if (!text.startsWith(`${FRONTMATTER_FENCE}\n`)) return null
  const end = text.indexOf(`\n${FRONTMATTER_FENCE}`, FRONTMATTER_FENCE.length)
  if (end === -1) return null
  const afterFence = end + 1 + FRONTMATTER_FENCE.length
  if (afterFence < text.length && text[afterFence] !== '\n') return null
  return {
    yaml: text.slice(FRONTMATTER_FENCE.length + 1, end + 1),
    body: text.slice(afterFence + 1).trim(),
  }
}

/** OKF §11.2: a null value or an empty string is the same as an absent key. */
function present<T>(value: T | null | undefined) {
  return value === null || value === '' ? undefined : value
}

/** The frontmatter as a value, or why it does not parse; duplicate keys do not (OKF §4). */
export function frontmatterValue(yamlText: string) {
  const document = parseDocument(yamlText)
  if (document.errors.length > 0) {
    return { ok: false, reason: document.errors.map((error) => error.message).join('; ') } as const
  }
  const value: unknown = document.toJS({ maxAliasCount: 0 })
  return { ok: true, value } as const
}

function hasCombType(value: unknown) {
  return Schema.is(Schema.Struct({ type: Schema.Literal(COMB_NOTE_TYPE) }))(value)
}

/** Reads the file Comb keeps note `id` in. */
export function readCombNoteFile(content: string, id: NoteId) {
  const parts = splitFrontmatter(content)
  if (!parts) return OTHER_FILE
  const parsed = frontmatterValue(parts.yaml)
  if (!parsed.ok) return unreadable(`Invalid frontmatter: ${parsed.reason}`)
  if (!hasCombType(parsed.value)) return OTHER_FILE
  const decoded = safeDecodeUnknown(combNoteFrontmatterSchema, parsed.value)
  if (!decoded.success) return unreadable(decoded.issues.join('; '))
  const fields = decoded.data
  if (fields['x-openwaggle-id'] !== id) {
    return unreadable(
      `Its x-openwaggle-id ${JSON.stringify(fields['x-openwaggle-id'])} is not ${id}`,
    )
  }
  return noteOfFields(fields, id, parts.body, fields['x-openwaggle-load'])
}

/**
 * A note from frontmatter `value` whose load kind the caller read, and `body` as its details: the
 * Vault provider's agent pages keep the load kind as `openwaggle: always` (#622 decision 24).
 * `other` when `value` carries no valid `x-openwaggle-id`.
 */
export function readNoteFields(value: unknown, body: string, load: NoteLoadKind) {
  const decoded = safeDecodeUnknown(noteFieldsSchema, value)
  if (!decoded.success) return unreadable(decoded.issues.join('; '))
  const id = decoded.data['x-openwaggle-id']
  if (!isNoteId(id)) return unreadable(`x-openwaggle-id ${JSON.stringify(id)} is not a note ID`)
  return noteOfFields(decoded.data, id, body, load)
}

function noteOfFields(
  fields: typeof noteFieldsSchema.Type,
  id: NoteId,
  body: string,
  load: NoteLoadKind,
) {
  const sourceSessionId = present(fields['x-openwaggle-source-session'])
  const expires = present(fields['x-openwaggle-expires'])
  const expiresAt = expires === undefined ? undefined : Date.parse(expires)
  // An expiry it cannot read is never taken as "does not expire" (as OKF §5.5 says of stale_after).
  if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
    return unreadable(`x-openwaggle-expires ${JSON.stringify(expires)} is not a time`)
  }
  const confirmedAt = userConfirmation(fields.verified)
  const note: Note = {
    id,
    environmentId: fields['x-openwaggle-environment'],
    // A hand-edited description may span lines (a `|` block, a quoted "\n"); the opening, updates,
    // search and token counts all take a note's text as one line. The file stays as written.
    text: noteTextAsOneLine(fields.description),
    ...(body ? { details: body } : {}),
    load,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
    createdAt: Date.parse(fields['x-openwaggle-created']),
    updatedAt: Date.parse(fields.generated.at),
    generatedBy: authorOf(fields.generated.by),
    ...(confirmedAt === undefined ? {} : { confirmedByUserAt: Date.parse(confirmedAt) }),
  }
  const status = present(fields.status)
  const retired = status !== undefined && !CURRENT_STATUSES.has(status)
  const reading: CombFileReading = { kind: 'note', note, retired }
  return reading
}

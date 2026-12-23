/**
 * The notes an extension's Memory provider returns, read into OpenWaggle's model (ADR 0097): IDs
 * qualified with the provider key, attributed, defaults filled (`load: 'on-demand'`, `generatedBy:
 * 'user'`), text and details capped like Comb's, read-only when the provider or the note says so.
 * A note that cannot be read is dropped and logged by provider key, never by its text.
 */
import type { MemoryProviderWriteNote } from '@openwaggle/extension-sdk'
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import type { NoteLoadKind } from '@shared/types/memory'
import {
  NOTE_DETAILS_MAX_LENGTH,
  NOTE_TEXT_MAX_LENGTH,
  type Note,
  noteTextAsOneLine,
} from '../../domain/memory/note'
import { noteLinkVerdict } from '../../domain/memory/note-link'
import { noteProviderOf, qualifiedNoteId } from '../../domain/memory/note-provider-ids'
import { type NoteSecretKind, scrubSecrets } from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import type { NoteSearchResult } from '../../ports/memory-provider'

const logger = createLogger('memory')

const ELLIPSIS = '…'

const readNoteSchema = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  details: Schema.optionalKey(Schema.String),
  load: Schema.optionalKey(Schema.Literals(NOTE_LOAD_KINDS)),
  expiresAt: Schema.optionalKey(Schema.Finite),
  sourceSessionId: Schema.optionalKey(Schema.String),
  importedFrom: Schema.optionalKey(Schema.String),
  createdAt: Schema.optionalKey(Schema.Finite),
  updatedAt: Schema.optionalKey(Schema.Finite),
  generatedBy: Schema.optionalKey(Schema.Literals(['agent', 'user'])),
  confirmedByUserAt: Schema.optionalKey(Schema.Finite),
  readOnly: Schema.optionalKey(Schema.Boolean),
  folder: Schema.optionalKey(Schema.String),
  openUrl: Schema.optionalKey(Schema.String),
})

type ReadNote = typeof readNoteSchema.Type

const searchResultSchema = Schema.Struct({
  note: Schema.Unknown,
  score: Schema.optionalKey(Schema.Finite),
  passage: Schema.optionalKey(Schema.String),
})

/** Which provider the notes come from. */
export interface ExtensionNoteSource {
  readonly key: string
  /** The provider is read-only, so every note is. */
  readonly readOnly: boolean
  /** The schemes besides https its extension's manifest declares in `openUrlSchemes` (Q53). */
  readonly openUrlSchemes?: readonly string[]
}

function capped(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - ELLIPSIS.length)}${ELLIPSIS}`
}

/** Whether capping `text` or `details` to the limits of a note cut something off. */
function wasShortened(text: string, details: string | undefined) {
  return (
    text.length > NOTE_TEXT_MAX_LENGTH ||
    (details !== undefined && details.length > NOTE_DETAILS_MAX_LENGTH)
  )
}

/**
 * The note's link, normalised, when it is one a person can be sent to (Q53, Q66): an `https:` link,
 * or one with a scheme on the SDK's allow list that its extension declares in `openUrlSchemes`. Any
 * other link (`file:`, `javascript:`, an undeclared `obsidian://`, one with a space or a password)
 * is dropped and logged by provider key, so "Open where it is kept" never leads to a refusal.
 */
function openableUrl(source: ExtensionNoteSource, url: string) {
  const verdict = noteLinkVerdict(url, source.openUrlSchemes ?? [])
  if (verdict.kind !== 'refused') return verdict.href
  logger.warn('A Memory provider gave a note a link OpenWaggle does not open; it is left out', {
    providerKey: source.key,
    scheme: verdict.scheme ?? 'not a URL',
    reason: verdict.reason,
  })
  return undefined
}

function logRemovedSecrets(what: string, providerKey: string, removed: readonly NoteSecretKind[]) {
  if (removed.length === 0) return
  logger.info(`Secrets removed from ${what}`, { providerKey, removed })
}

/** The optional text fields a note keeps only when the provider gave them a value. */
function presentTexts(
  source: ExtensionNoteSource,
  read: ReadNote,
  scrubbedDetails: string | undefined,
) {
  const openUrl = read.openUrl ? openableUrl(source, read.openUrl) : undefined
  return {
    ...(scrubbedDetails ? { details: capped(scrubbedDetails, NOTE_DETAILS_MAX_LENGTH) } : {}),
    ...(read.sourceSessionId ? { sourceSessionId: read.sourceSessionId } : {}),
    ...(read.importedFrom ? { importedFrom: read.importedFrom } : {}),
    ...(read.folder ? { folder: read.folder } : {}),
    ...(openUrl === undefined ? {} : { openUrl }),
  }
}

function times(read: ReadNote) {
  const createdAt = read.createdAt ?? read.updatedAt ?? 0
  return {
    createdAt,
    updatedAt: read.updatedAt ?? createdAt,
    ...(read.expiresAt === undefined ? {} : { expiresAt: read.expiresAt }),
    ...(read.confirmedByUserAt === undefined ? {} : { confirmedByUserAt: read.confirmedByUserAt }),
  }
}

/** Scrubs uncapped text and details first, then checks whether capping either loses content. */
function scrubbedContentOf(source: ExtensionNoteSource, read: ReadNote) {
  const rawOneLine = noteTextAsOneLine(read.text)
  const rawDetails = read.details?.trim()
  const scrubbedText = scrubSecrets(read.text)
  const text = noteTextAsOneLine(scrubbedText.text)
  const scrubbedDetails = read.details === undefined ? undefined : scrubSecrets(read.details)
  const details = scrubbedDetails?.text.trim()
  const removed = [...new Set([...scrubbedText.removed, ...(scrubbedDetails?.removed ?? [])])]
  logRemovedSecrets('a note a provider returned', source.key, removed)
  const shortened = wasShortened(rawOneLine, rawDetails) || wasShortened(text, details)
  return { text, details, shortened }
}

/** A note the provider returned, in OpenWaggle's model, or null (logged) when it cannot be read. */
export function noteOf(source: ExtensionNoteSource, raw: unknown) {
  const decoded = safeDecodeUnknown(readNoteSchema, raw)
  if (!decoded.success || decoded.data.id === '' || noteTextAsOneLine(decoded.data.text) === '') {
    logger.warn('A Memory provider returned a note OpenWaggle cannot read; it is left out', {
      providerKey: source.key,
      issues: decoded.success ? ['empty id or text'] : decoded.issues,
    })
    return null
  }
  const read = decoded.data
  const { text, details, shortened } = scrubbedContentOf(source, read)
  const note: Note = {
    id: qualifiedNoteId(source.key, read.id),
    // The provider does not say which Session Host wrote the note; its key says where it lives.
    environmentId: source.key,
    text: capped(text, NOTE_TEXT_MAX_LENGTH),
    load: read.load ?? 'on-demand',
    generatedBy: read.generatedBy ?? 'user',
    providerKey: source.key,
    ...(source.readOnly || read.readOnly === true ? { readOnly: true } : {}),
    ...(shortened ? { shortened: true as const } : {}),
    ...presentTexts(source, read, details),
    ...times(read),
  }
  return note
}

export function notesOf(source: ExtensionNoteSource, raw: readonly unknown[]) {
  return raw.flatMap((entry) => noteOf(source, entry) ?? [])
}

/** The provider's own ID for a note OpenWaggle names. */
export function rawIdOf(id: string) {
  return noteProviderOf(id)?.rawId ?? id
}

/** `notes` with the load kinds OpenWaggle keeps for them (host pins) put in. */
export function withPins(notes: readonly Note[], pins: ReadonlyMap<string, NoteLoadKind>) {
  if (pins.size === 0) return notes
  return notes.map((note) => {
    const load = pins.get(rawIdOf(note.id))
    return load === undefined || load === note.load ? note : { ...note, load }
  })
}

/** One search result, or none when its note cannot be read. */
export function searchResultOf(
  source: ExtensionNoteSource,
  raw: unknown,
  pins: ReadonlyMap<string, NoteLoadKind>,
) {
  const decoded = safeDecodeUnknown(searchResultSchema, raw)
  const note = decoded.success ? noteOf(source, decoded.data.note) : null
  if (!decoded.success || note === null) return []
  const [pinned = note] = withPins([note], pins)
  const rawPassage = decoded.data.passage
  const scrubbedPassage = rawPassage === undefined ? undefined : scrubSecrets(rawPassage)
  if (scrubbedPassage !== undefined) {
    logRemovedSecrets('a found passage', source.key, scrubbedPassage.removed)
  }
  const passage = scrubbedPassage?.text.trim()
  const result: NoteSearchResult = {
    note: pinned,
    ...(decoded.data.score === undefined ? {} : { score: decoded.data.score }),
    ...(passage ? { passage: capped(passage, NOTE_DETAILS_MAX_LENGTH) } : {}),
  }
  return [result]
}

/** The note as the SDK's save takes it, with the provider's own ID. */
export function writeNoteOf(note: Note) {
  const write: MemoryProviderWriteNote = {
    id: rawIdOf(note.id),
    text: note.text,
    ...(note.details === undefined ? {} : { details: note.details }),
    load: note.load,
    ...(note.expiresAt === undefined ? {} : { expiresAt: note.expiresAt }),
    ...(note.sourceSessionId === undefined ? {} : { sourceSessionId: note.sourceSessionId }),
    ...(note.importedFrom === undefined ? {} : { importedFrom: note.importedFrom }),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    generatedBy: note.generatedBy,
    ...(note.confirmedByUserAt === undefined ? {} : { confirmedByUserAt: note.confirmedByUserAt }),
  }
  return write
}

/**
 * Importing notes from other tools into Personal notes (#622 decision 8, slice 16; maintainer
 * decisions 2026-12-18 Q20 and Q21). Settings > Memory lists the memory files found here, splits
 * the one the person picks (or a Markdown file they chose) into draft notes for a review, and
 * imports the notes they ticked, as they edited them, into Personal notes. Several providers may
 * run (ADR 0097): the duplicate check reads every provider's Personal notes, and each save names no
 * provider, so the coordinator routes it to the write destination.
 *
 * - No model: the files split by rule (`note-import-entries.ts`).
 * - Secrets are scrubbed before a draft is shown, and again before each save.
 * - A note whose text Personal notes already hold is marked in the review and skipped on import.
 * - An imported note loads on demand, names no Session, and is the person's (`generatedBy: 'user'`):
 *   they chose and could edit every one. Its `importedFrom` names the file it came from
 *   (maintainer decision Q22), which the notes page shows and the agent never sees.
 * - The other tool's files are only read. One note that fails does not stop the rest.
 */
import type {
  MemoryImportDraft,
  MemoryImportPreview,
  MemoryImportPreviewRequest,
  MemoryImportSource,
  MemoryNotesImportReport,
  MemoryNotesImportRequest,
} from '@shared/types/memory-note-import'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  formatNoteId,
  type Note,
  NOTE_ID_RANDOM_BYTES,
  normalizeNoteDetails,
  normalizeNoteText,
  noteTextAsOneLine,
  PERSONAL_NOTES,
} from '../../domain/memory/note'
import { importedNoteDraft, importedNoteKey } from '../../domain/memory/note-import-entries'
import type { ImportedEntry } from '../../domain/memory/note-import-entries'
import { markdownNoteEntries } from '../../domain/memory/note-import-entries'
import {
  onlySecretsRefusal,
  scrubNoteForSaving,
  scrubSecrets,
} from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import { EnvironmentIdentity } from '../../ports/environment-identity'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import {
  findMemoryImportSources,
  type MemoryImportLocations,
  memoryFileEntries,
  memoryImportLocations,
  readMemoryFile,
} from './note-import-sources'

const logger = createLogger('memory')

const NO_MEMORY = 'Memory is not available here.'
const GONE = 'This file is no longer there. Choose another.'

const TOOL_NAMES = { hermes: 'Hermes', openclaw: 'OpenClaw' } as const

/** "Hermes USER.md", or "Hermes MEMORY.md (profile work)". */
function originOf(source: MemoryImportSource) {
  const name = `${TOOL_NAMES[source.tool]} ${source.file}`
  return source.profile === undefined ? name : `${name} (profile ${source.profile})`
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function unavailable(reason: string) {
  const preview: MemoryImportPreview = { kind: 'unavailable', reason }
  return preview
}

/** The memory files of other tools on this computer. */
export function listMemoryImportSources(
  locations: MemoryImportLocations = memoryImportLocations(),
) {
  return Effect.promise(() => findMemoryImportSources(locations)).pipe(
    Effect.map((sources) => ({ sources })),
  )
}

/** The texts of every Personal note, compared as `importedNoteKey` does. */
function personalNoteKeys(provider: MemoryProviderShape) {
  return provider
    .list({ scope: PERSONAL_NOTES, expiry: 'all' })
    .pipe(Effect.map(({ notes }) => new Set(notes.map((note) => importedNoteKey(note.text)))))
}

/** The entry as a draft: scrubbed first, so shortening cannot cut a secret in two. */
function draftOf(entry: ImportedEntry, held: ReadonlySet<string>) {
  const body = scrubSecrets(entry.body)
  const section = entry.section === undefined ? undefined : scrubSecrets(entry.section)
  const draft = importedNoteDraft({
    body: body.text,
    ...(section === undefined ? {} : { section: section.text }),
  })
  const removed = [...new Set([...body.removed, ...(section?.removed ?? [])])]
  const refused = onlySecretsRefusal(draft.text, removed)
  const shown: MemoryImportDraft = {
    text: draft.text,
    ...(draft.details === undefined ? {} : { details: draft.details }),
    ...(draft.shortened ? { shortened: true } : {}),
    ...(removed.length > 0 ? { removedSecrets: removed } : {}),
    ...(held.has(importedNoteKey(draft.text)) ? { alreadyThere: true } : {}),
    ...(refused === undefined ? {} : { refused }),
  }
  return shown
}

/** One draft per entry; an entry the file repeats is shown once. */
function draftsOf(entries: readonly ImportedEntry[], held: ReadonlySet<string>) {
  const seen = new Set<string>()
  const drafts: MemoryImportDraft[] = []
  for (const entry of entries) {
    const draft = draftOf(entry, held)
    const key = importedNoteKey(draft.text)
    if (seen.has(key)) continue
    seen.add(key)
    drafts.push(draft)
  }
  return drafts
}

/** The entries and name of the file to review, or why it cannot be read. */
function fileToReview(request: MemoryImportPreviewRequest, locations: MemoryImportLocations) {
  return Effect.promise(async () => {
    if (request.kind === 'chosen') {
      return { origin: request.name, entries: markdownNoteEntries(request.text) } as const
    }
    // Only a file found here is read, so a request cannot name any file on this computer.
    const sources = await findMemoryImportSources(locations)
    const source = sources.find((candidate) => candidate.path === request.path)
    if (!source) return { unavailable: GONE } as const
    const text = await readMemoryFile(source.path).catch((error: unknown) => {
      logger.warn('A memory file to import could not be read', { error: errorMessage(error) })
      return null
    })
    if (text === null) return { unavailable: GONE } as const
    return { origin: originOf(source), entries: memoryFileEntries(source.tool, text) } as const
  })
}

/** The file as draft notes for the review; never fails. */
export function previewMemoryImport(
  request: MemoryImportPreviewRequest,
  locations: MemoryImportLocations = memoryImportLocations(),
) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return unavailable(NO_MEMORY)
    const file = yield* fileToReview(request, locations)
    if ('unavailable' in file) return unavailable(file.unavailable)
    const held = yield* personalNoteKeys(provider.value)
    const preview: MemoryImportPreview = {
      kind: 'drafts',
      origin: file.origin,
      drafts: draftsOf(file.entries, held),
    }
    return preview
  }).pipe(Effect.catch((error) => Effect.succeed(unavailable(error.message))))
}

interface ImportTally {
  imported: number
  readonly skipped: string[]
  readonly failed: { readonly text: string; readonly reason: string }[]
}

interface ImportContext {
  readonly provider: MemoryProviderShape
  readonly environmentId: string
  /** The file the notes came from, as each note's `importedFrom`. */
  readonly importedFrom: string
  readonly held: Set<string>
  readonly now: number
  readonly randomBytes: (length: number) => Uint8Array
}

/** The note to save for one requested note, or why it cannot be saved. */
function importedNote(
  context: ImportContext,
  requested: MemoryNotesImportRequest['notes'][number],
  createdAt: number,
) {
  const text = normalizeNoteText(requested.text)
  if (!text.ok) return { ok: false, reason: text.reason } as const
  const details = normalizeNoteDetails(requested.details)
  if (!details.ok) return { ok: false, reason: details.reason } as const
  const scrubbed = scrubNoteForSaving({
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
  })
  if (!scrubbed.ok) return { ok: false, reason: scrubbed.reason } as const
  const note: Note = {
    id: formatNoteId(createdAt, context.randomBytes(NOTE_ID_RANDOM_BYTES)),
    environmentId: context.environmentId,
    text: scrubbed.content.text,
    ...(scrubbed.content.details === undefined ? {} : { details: scrubbed.content.details }),
    load: 'on-demand',
    createdAt,
    updatedAt: createdAt,
    generatedBy: 'user',
    importedFrom: context.importedFrom,
  }
  return { ok: true, note } as const
}

function importOne(
  context: ImportContext,
  requested: MemoryNotesImportRequest['notes'][number],
  index: number,
  tally: ImportTally,
) {
  return Effect.gen(function* () {
    const key = importedNoteKey(requested.text)
    if (context.held.has(key)) {
      tally.skipped.push(requested.text)
      return
    }
    // A millisecond apart, so the notes list in the order the file had them.
    const built = importedNote(context, requested, context.now + index)
    if (!built.ok) {
      tally.failed.push({ text: requested.text, reason: built.reason })
      return
    }
    const saved = yield* context.provider
      .save({ scope: PERSONAL_NOTES, note: built.note, newNote: true })
      .pipe(Effect.result)
    if (saved._tag === 'Failure') {
      tally.failed.push({ text: requested.text, reason: saved.failure.message })
      return
    }
    tally.imported += 1
    context.held.add(key)
  })
}

function failedAll(request: MemoryNotesImportRequest, reason: string) {
  const report: MemoryNotesImportReport = {
    imported: 0,
    skipped: [],
    failed: request.notes.map((note) => ({ text: note.text, reason })),
  }
  return report
}

/** The file's name as the person's notes keep it: one line, with no secret in it. */
function originLabel(origin: string) {
  return scrubSecrets(noteTextAsOneLine(origin)).text
}

function defaultRandomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length))
}

/** Imports the notes the person ticked into Personal notes, one by one; never fails. */
export function importMemoryNotes(
  request: MemoryNotesImportRequest,
  now: number = Date.now(),
  randomBytes: (length: number) => Uint8Array = defaultRandomBytes,
) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    const environment = yield* Effect.serviceOption(EnvironmentIdentity)
    if (Option.isNone(provider) || Option.isNone(environment)) {
      return failedAll(request, NO_MEMORY)
    }
    const held = yield* personalNoteKeys(provider.value)
    const context: ImportContext = {
      provider: provider.value,
      environmentId: yield* environment.value.current(),
      importedFrom: originLabel(request.origin),
      held,
      now,
      randomBytes,
    }
    const tally: ImportTally = { imported: 0, skipped: [], failed: [] }
    for (const [index, note] of request.notes.entries()) {
      yield* importOne(context, note, index, tally)
    }
    logger.info('Notes imported into Personal notes', {
      imported: tally.imported,
      skipped: tally.skipped.length,
      failed: tally.failed.length,
    })
    const report: MemoryNotesImportReport = { ...tally }
    return report
  }).pipe(Effect.catch((error) => Effect.succeed(failedAll(request, error.message))))
}

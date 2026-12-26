/**
 * Copying Personal notes from one Memory provider into another (#622 decisions 5 and 24, ADR
 * 0097), for Settings > Memory. Several providers run at once behind the one `MemoryProvider`
 * coordinator, so each side is named by its provider key (`comb` or `ext:<extensionId>/<id>`):
 * the copy lists one provider's notes and saves each into the other. OpenWaggle owns the copy;
 * each provider only stores.
 *
 * - Only Personal notes: Project notes wait for stage 7.
 * - A note keeps its fields: text, details, source Session, where it was imported from, created,
 *   expiry, confirmation and pin. A pinned note that would take the always-loaded notes past the
 *   one limit every provider shares is copied on demand instead, and the report names it
 *   (decision 16). Where the
 *   source kept it (its folder, its link) stays with the source.
 * - The note goes in under its own ID in the source provider. Comb takes only its own IDs, so a
 *   note copied into Comb under another kind of ID gets a new one.
 * - A note the target already holds, by that ID or by the same text and details, is skipped, so
 *   copying back and forth copies nothing twice. A read-only note is never copied: it stays where
 *   its owner keeps it.
 * - A note that OpenWaggle had to shorten when it read it (text over 300 characters, details over
 *   4,000) is copied as read, and the report lists it as shortened: the copy is not the whole note.
 *   Nothing writes it back to its source.
 * - The originals are never changed, and one note that fails does not stop the rest.
 */
import type {
  MemoryCopiedNote,
  MemoryNoteCopyFailure,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryProviderNotesCount,
} from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { checkAlwaysLoadedSave } from '../../domain/memory/always-loaded-limit'
import {
  formatNoteId,
  isNoteExpired,
  isNoteId,
  type Note,
  NOTE_ID_RANDOM_BYTES,
  NoteId,
  PERSONAL_NOTES,
} from '../../domain/memory/note'
import { COMB_PROVIDER_KEY, noteProviderOf } from '../../domain/memory/note-provider-ids'
import { createLogger } from '../../logger'
import { EnvironmentIdentity } from '../../ports/environment-identity'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SettingsService } from '../../services/settings-service'

const logger = createLogger('memory')

const NO_MEMORY = 'Memory is not available here.'

interface CopyNotesInput {
  readonly provider: MemoryProviderShape
  readonly from: string
  readonly to: string
  /** The always-loaded limit in tokens, shared by every provider's Personal notes. */
  readonly limitTokens: number
  /** The Environment identity for a copied note that names none. */
  readonly environmentId: string | undefined
  readonly now: number
  readonly randomBytes: (length: number) => Uint8Array
}

interface CopyTally {
  copied: number
  skipped: number
  readonly failed: MemoryNoteCopyFailure[]
  readonly unpinned: MemoryCopiedNote[]
  readonly shortened: MemoryCopiedNote[]
  readonly unread: { readonly scope: typeof PERSONAL_NOTES; readonly reason: string }[]
}

/** The notes a copy takes: the agent's and the person's, never a read-only one. */
function copyable(notes: readonly Note[]) {
  return notes.filter((note) => note.readOnly !== true)
}

function loadsAlways(note: Note, now: number) {
  return note.load === 'always' && !isNoteExpired(note, now)
}

/** The ID the provider holding `note` uses for it. */
function rawIdOf(note: Pick<Note, 'id'>) {
  return noteProviderOf(note.id)?.rawId ?? note.id
}

function contentKey(note: Pick<Note, 'text' | 'details'>) {
  return JSON.stringify([note.text, note.details ?? ''])
}

/**
 * One provider's Personal notes, or why they cannot be read. The coordinator may answer a list
 * without a provider that failed or was too slow, naming it in `skipped`.
 */
function providerNotes(provider: MemoryProviderShape, providerKey: string) {
  return provider.list({ scope: PERSONAL_NOTES, expiry: 'all', providerKey }).pipe(
    Effect.map((listed) => {
      const skipped = listed.skipped?.find((entry) => entry.providerKey === providerKey)
      return skipped === undefined
        ? ({ ok: true, notes: listed.notes } as const)
        : ({ ok: false, reason: skipped.reason } as const)
    }),
    Effect.catch((error) => Effect.succeed({ ok: false, reason: error.message } as const)),
  )
}

/** What the target already holds, by the provider's own ID and by text and details. */
class HeldNotes {
  private readonly rawIds: Set<string>
  private readonly contents: Set<string>

  constructor(notes: readonly Note[]) {
    this.rawIds = new Set(notes.map(rawIdOf))
    this.contents = new Set(notes.map(contentKey))
  }

  has(note: Note) {
    return this.rawIds.has(rawIdOf(note)) || this.contents.has(contentKey(note))
  }

  add(note: Note) {
    this.rawIds.add(rawIdOf(note))
    this.contents.add(contentKey(note))
  }
}

/** The note as the target saves it: OpenWaggle's fields only, under an ID the target takes. */
function copyFor(input: CopyNotesInput, note: Note, fits: boolean) {
  const {
    providerKey: _provider,
    folder: _folder,
    openUrl: _openUrl,
    shortened: _shortened,
    ...fields
  } = note
  const rawId = rawIdOf(note)
  const id =
    input.to !== COMB_PROVIDER_KEY || isNoteId(rawId)
      ? NoteId(rawId)
      : formatNoteId(note.createdAt, input.randomBytes(NOTE_ID_RANDOM_BYTES))
  const copy: Note = {
    ...fields,
    id,
    // Extension notes carry their provider key as `environmentId`; a copy into another provider gets
    // this Host's Environment identity instead.
    ...(input.from !== COMB_PROVIDER_KEY && input.environmentId !== undefined
      ? { environmentId: input.environmentId }
      : {}),
    ...(fits ? {} : { load: 'on-demand' as const }),
  }
  return copy
}

/**
 * The always-loaded Personal notes a Session would open with once the copy lands: every provider
 * that is on shares one limit (ADR 0097), and the target's own notes count even while it is off.
 * The source's do not: the copies stand for them, as the person turns the source off after.
 */
function sharedAlwaysLoaded(input: CopyNotesInput, target: readonly Note[]) {
  return input.provider.list({ scope: PERSONAL_NOTES, load: 'always' }).pipe(
    Effect.map(({ notes }) => notes.filter((note) => note.providerKey !== input.from)),
    Effect.catch(() => Effect.succeed<readonly Note[]>([])),
    Effect.map((shared) => {
      const byId = new Map([...shared, ...target].map((note) => [note.id, note]))
      return [...byId.values()].filter((note) => loadsAlways(note, input.now))
    }),
  )
}

function copyNotesBetween(input: CopyNotesInput) {
  return Effect.gen(function* () {
    const tally: CopyTally = {
      copied: 0,
      skipped: 0,
      failed: [],
      unpinned: [],
      shortened: [],
      unread: [],
    }
    const listed = yield* providerNotes(input.provider, input.from)
    if (!listed.ok) {
      tally.unread.push({ scope: PERSONAL_NOTES, reason: listed.reason })
      return tally
    }
    const notes = copyable(listed.notes)
    if (notes.length === 0) return tally
    const target = yield* providerNotes(input.provider, input.to)
    if (!target.ok) {
      for (const note of notes) {
        tally.failed.push({ noteId: note.id, text: note.text, reason: target.reason })
      }
      return tally
    }
    const held = new HeldNotes(target.notes)
    const alwaysLoaded = yield* sharedAlwaysLoaded(input, target.notes)
    for (const note of notes) {
      // A copy is an ordinary note where it goes, so only its line loads, never a page's text.
      const { details: _details, ...line } = note
      if (held.has(note)) {
        tally.skipped += 1
        continue
      }
      const pinned = loadsAlways(note, input.now)
      const fits =
        !pinned ||
        checkAlwaysLoadedSave({ alwaysLoaded, note: line, limitTokens: input.limitTokens }).fits
      const copy = copyFor(input, note, fits)
      const saved = yield* input.provider
        .save({ scope: PERSONAL_NOTES, note: copy, providerKey: input.to })
        .pipe(Effect.result)
      if (saved._tag === 'Failure') {
        tally.failed.push({ noteId: note.id, text: note.text, reason: saved.failure.message })
        continue
      }
      tally.copied += 1
      held.add(copy)
      if (loadsAlways(copy, input.now)) alwaysLoaded.push(copy)
      if (!fits) tally.unpinned.push({ noteId: note.id, text: note.text })
      if (note.shortened === true) tally.shortened.push({ noteId: note.id, text: note.text })
    }
    return tally
  })
}

/** "Copy your N notes into …?": the Personal notes a copy from `providerKey` would take. */
export function countProviderNotes(providerKey: string) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) {
      const none: MemoryProviderNotesCount = { kind: 'unavailable', reason: NO_MEMORY }
      return none
    }
    const listed = yield* providerNotes(provider.value, providerKey)
    const count: MemoryProviderNotesCount = listed.ok
      ? { kind: 'counted', notes: copyable(listed.notes).length }
      : { kind: 'unavailable', reason: listed.reason }
    return count
  })
}

function unreadReport(reason: string) {
  const report: MemoryNotesCopyReport = {
    copied: 0,
    skipped: 0,
    failed: [],
    unpinned: [],
    shortened: [],
    unread: [{ scope: PERSONAL_NOTES, reason }],
  }
  return report
}

function defaultRandomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length))
}

/**
 * Copies the Personal notes of provider `from` into provider `to`. Never fails: the report says
 * what it did.
 */
export function copyMemoryNotes(
  request: MemoryNotesCopyRequest,
  now: number = Date.now(),
  randomBytes: (length: number) => Uint8Array = defaultRandomBytes,
) {
  return Effect.gen(function* () {
    if (request.from === request.to) {
      const nothing: MemoryNotesCopyReport = {
        copied: 0,
        skipped: 0,
        failed: [],
        unpinned: [],
        shortened: [],
        unread: [],
      }
      return nothing
    }
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return unreadReport(NO_MEMORY)
    const settings = yield* (yield* SettingsService).get()
    const environment = yield* Effect.serviceOption(EnvironmentIdentity)
    const environmentId = Option.isSome(environment)
      ? yield* environment.value.current().pipe(Effect.catch(() => Effect.succeed(undefined)))
      : undefined
    const tally = yield* copyNotesBetween({
      provider: provider.value,
      from: request.from,
      to: request.to,
      limitTokens: settings.memoryAlwaysLoadedLimit,
      environmentId,
      now,
      randomBytes,
    })
    logger.info('Notes copied to another Memory provider', {
      from: request.from,
      to: request.to,
      copied: tally.copied,
      skipped: tally.skipped,
      failed: tally.failed.length,
      unpinned: tally.unpinned.length,
      shortened: tally.shortened.length,
      unread: tally.unread.length,
    })
    const report: MemoryNotesCopyReport = { ...tally }
    return report
  }).pipe(Effect.catch((error) => Effect.succeed(unreadReport(error.message))))
}

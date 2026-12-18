/**
 * Copying notes when the user switches Memory provider (#622 decisions 5 and 24): Settings >
 * Memory asks "Copy your N notes into …?" and, on Copy, the Session Host copies every note of every
 * set from the provider in use into the chosen one before Settings switches to it. Two providers,
 * no harness: OpenWaggle owns the copy, each provider only stores.
 *
 * - A note keeps every field: ID, text, details, source Session, created, expiry, confirmation and
 *   pin. A pinned note that would take the target's always-loaded notes past the limit is copied
 *   on demand instead, and the report names it (decision 16).
 * - A note whose ID the target already holds is skipped, so switching back and forth copies
 *   nothing twice. A page the user wrote in their vault is never copied: it stays theirs.
 * - The originals are never changed, and one note that fails does not stop the rest.
 */
import type {
  MemoryCopiedNote,
  MemoryNoteCopyFailure,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryProviderNotesCount,
} from '@shared/types/memory-notes-page'
import type { MemoryProviderChoice } from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { checkAlwaysLoadedSave } from '../../domain/memory/always-loaded-limit'
import { isNoteExpired, type Note, type NoteScope, PERSONAL_NOTES } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import { MemoryProviders } from '../../ports/memory-providers'
import { SettingsService } from '../../services/settings-service'

const logger = createLogger('memory')

/** Shown when the runtime has no providers to copy between, which the Session Host always has. */
const NO_PROVIDERS = 'Memory is not available here.'

export interface CopyNotesInput {
  readonly from: MemoryProviderShape
  readonly to: MemoryProviderShape
  /** The sets to copy; each note stays in its set. */
  readonly scopes: readonly NoteScope[]
  /** The always-loaded limit in tokens, applied to each of the target's sets. */
  readonly limitTokens: number
  readonly now: number
}

interface CopyTally {
  copied: number
  skipped: number
  readonly failed: MemoryNoteCopyFailure[]
  readonly unpinned: MemoryCopiedNote[]
  readonly unread: { readonly scope: NoteScope; readonly reason: string }[]
}

/** The notes a copy takes: the agent's and the person's from Settings, never a user's page. */
function copyable(notes: readonly Note[]) {
  return notes.filter((note) => note.readOnly !== true)
}

function loadsAlways(note: Note, now: number) {
  return note.load === 'always' && !isNoteExpired(note, now)
}

function copyScope(input: CopyNotesInput, scope: NoteScope, tally: CopyTally) {
  return Effect.gen(function* () {
    const listed = yield* input.from.list({ scope, expiry: 'all' }).pipe(Effect.result)
    if (listed._tag === 'Failure') {
      tally.unread.push({ scope, reason: listed.failure.message })
      return
    }
    const notes = copyable(listed.success.notes)
    if (notes.length === 0) return
    const held = yield* input.to.list({ scope, expiry: 'all' }).pipe(Effect.result)
    if (held._tag === 'Failure') {
      for (const note of notes) {
        tally.failed.push({ noteId: note.id, text: note.text, reason: held.failure.message })
      }
      return
    }
    const heldIds = new Set<string>(held.success.notes.map((note) => note.id))
    const alwaysLoaded = held.success.notes.filter((note) => loadsAlways(note, input.now))
    for (const note of notes) {
      if (heldIds.has(note.id)) {
        tally.skipped += 1
        continue
      }
      const fits =
        !loadsAlways(note, input.now) ||
        checkAlwaysLoadedSave({ alwaysLoaded, note, limitTokens: input.limitTokens }).fits
      const copy: Note = fits ? note : { ...note, load: 'on-demand' }
      const saved = yield* input.to.save({ scope, note: copy }).pipe(Effect.result)
      if (saved._tag === 'Failure') {
        tally.failed.push({ noteId: note.id, text: note.text, reason: saved.failure.message })
        continue
      }
      tally.copied += 1
      heldIds.add(note.id)
      if (loadsAlways(copy, input.now)) alwaysLoaded.push(copy)
      if (!fits) tally.unpinned.push({ noteId: note.id, text: note.text })
    }
  })
}

/** Copies the notes of `from` into `to`, set by set. Never fails: the report says what did. */
export function copyNotesBetween(input: CopyNotesInput) {
  return Effect.gen(function* () {
    const tally: CopyTally = { copied: 0, skipped: 0, failed: [], unpinned: [], unread: [] }
    for (const scope of input.scopes) yield* copyScope(input, scope, tally)
    const report: MemoryNotesCopyReport = { ...tally }
    return report
  })
}

/**
 * How many notes a copy from `provider` would take. A set other than Personal notes that cannot be
 * read is left out of the count; the copy reports it.
 */
export function countCopyableNotes(provider: MemoryProviderShape, scopes: readonly NoteScope[]) {
  return Effect.gen(function* () {
    let notes = 0
    for (const scope of scopes) {
      const listed = yield* provider.list({ scope, expiry: 'all' }).pipe(Effect.result)
      if (listed._tag === 'Success') {
        notes += copyable(listed.success.notes).length
        continue
      }
      if (scope.kind === 'personal') {
        const count: MemoryProviderNotesCount = {
          kind: 'unavailable',
          reason: listed.failure.message,
        }
        return count
      }
    }
    const count: MemoryProviderNotesCount = { kind: 'counted', notes }
    return count
  })
}

/**
 * Every set a provider may hold notes in: Personal notes, and each project that keeps notes of its
 * own or has a folder chosen for them. No provider operation lists sets, and Comb names a
 * project's default folder by a hash of its path, so Settings is what names the projects.
 */
export function copyScopes(settings: Settings) {
  const projects = new Set<string>([
    ...Object.entries(settings.memoryByProject).flatMap(([projectPath, project]) =>
      project.keepProjectNotes === true ? [projectPath] : [],
    ),
    ...Object.keys(settings.memoryCombFolders.projects),
    ...Object.keys(settings.memoryVault.projects),
  ])
  const scopes: NoteScope[] = [
    PERSONAL_NOTES,
    ...[...projects].map((projectPath) => ({ kind: 'project' as const, projectPath })),
  ]
  return scopes
}

function withProviders<A>(
  none: A,
  use: (
    providers: Readonly<Record<MemoryProviderChoice, MemoryProviderShape>>,
    settings: Settings,
  ) => Effect.Effect<A>,
) {
  return Effect.gen(function* () {
    const providers = yield* Effect.serviceOption(MemoryProviders)
    if (Option.isNone(providers)) return none
    const settings = yield* (yield* SettingsService).get()
    return yield* use(providers.value.byChoice, settings)
  })
}

/** "Copy your N notes into …?": the notes a copy from `choice` would take. */
export function memoryProviderNotesCount(choice: MemoryProviderChoice) {
  const none: MemoryProviderNotesCount = { kind: 'unavailable', reason: NO_PROVIDERS }
  return withProviders(none, (providers, settings) =>
    countCopyableNotes(providers[choice], copyScopes(settings)),
  )
}

/** The copy Settings > Memory asks for before it switches provider. */
export function copyMemoryNotes(request: MemoryNotesCopyRequest, now: number = Date.now()) {
  const nothing: MemoryNotesCopyReport = {
    copied: 0,
    skipped: 0,
    failed: [],
    unpinned: [],
    unread: [],
  }
  if (request.from === request.to) return Effect.succeed(nothing)
  return withProviders(nothing, (providers, settings) =>
    copyNotesBetween({
      from: providers[request.from],
      to: providers[request.to],
      scopes: copyScopes(settings),
      limitTokens: settings.memoryAlwaysLoadedLimit,
      now,
    }).pipe(
      Effect.tap((report) =>
        Effect.sync(() =>
          logger.info('Notes copied to another Memory provider', {
            from: request.from,
            to: request.to,
            copied: report.copied,
            skipped: report.skipped,
            failed: report.failed.length,
            unpinned: report.unpinned.length,
            unread: report.unread.length,
          }),
        ),
      ),
    ),
  )
}

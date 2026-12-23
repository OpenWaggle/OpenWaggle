/**
 * The Memory page's list of one set of notes (#622 decision 20): grouped into always loaded,
 * on demand and expired, each note with its estimated tokens and the Session it came from, and
 * Comb's folder for the set. A store that cannot be read is a page that says so, never a failure.
 */
import { isChatSession } from '@shared/domain/chat-session'
import { SessionId } from '@shared/types/brand'
import type { NoteSource } from '@shared/types/memory'
import type {
  MemoryNoteSource,
  MemoryNoteView,
  MemoryNotesPage,
  MemoryStoreFolderView,
} from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { Note, NoteScope } from '../../domain/memory/note'
import { groupNotesForPage, noteOpeningTokens } from '../../domain/memory/notes-page-groups'
import { createLogger } from '../../logger'
import { MemoryProvider } from '../../ports/memory-provider'
import { MemoryStoreFolders } from '../../ports/memory-store-folder'
import { SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'

const logger = createLogger('memory')

/** Shown when the runtime has no Memory provider, which the Session Host always provides. */
const NO_PROVIDER = 'Memory is not available here.'

export function noteSourcesOf(sessionIds: readonly string[]) {
  return Effect.gen(function* () {
    const unique = [...new Set(sessionIds)]
    const sources = new Map<string, NoteSource>()
    if (unique.length === 0) return sources
    const sessions = yield* (yield* SessionRepository).listByIds(unique.map(SessionId))
    const found = new Map(sessions.map((session) => [String(session.id), session]))
    for (const sessionId of unique) {
      const session = found.get(sessionId)
      sources.set(
        sessionId,
        session
          ? { kind: 'session', sessionId, title: session.title, chat: isChatSession(session) }
          : { kind: 'deleted-session', sessionId },
      )
    }
    return sources
  })
}

/** Comb's folder for the set, or null when the provider keeps notes in no folder. */
function folderView(scope: NoteScope) {
  return Effect.gen(function* () {
    const folders = yield* Effect.serviceOption(MemoryStoreFolders)
    if (Option.isNone(folders)) return null
    return yield* folders.value.folderOf(scope).pipe(
      Effect.map((folder) => folder satisfies MemoryStoreFolderView),
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('The notes folder could not be resolved', { error: error.message })
          return null
        }),
      ),
    )
  })
}

function noteView(
  note: Note,
  sources: ReadonlyMap<string, MemoryNoteSource>,
  overLimit: ReadonlySet<string>,
) {
  const none: MemoryNoteSource = { kind: 'none' }
  const source = note.sourceSessionId === undefined ? none : sources.get(note.sourceSessionId)
  // Spread, so a field a later Note carries (the person's confirmation) reaches the page as is.
  const view: MemoryNoteView = {
    ...note,
    tokens: noteOpeningTokens(note),
    ...(overLimit.has(note.id) ? { overLimit: true } : {}),
    source: source ?? none,
  }
  return view
}

/** The page for one set of notes at `now`. */
export function listMemoryNotesPage(scope: NoteScope, now: number = Date.now()) {
  return Effect.gen(function* () {
    const folder = yield* folderView(scope)
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) {
      const page: MemoryNotesPage = { kind: 'unavailable', scope, folder, reason: NO_PROVIDER }
      return page
    }
    const listed = yield* provider.value.list({ scope, expiry: 'all' }).pipe(Effect.result)
    if (listed._tag === 'Failure') {
      const page: MemoryNotesPage = {
        kind: 'unavailable',
        scope,
        folder,
        reason: listed.failure.message,
      }
      return page
    }
    const { notes, skipped } = listed.success
    const settings = yield* (yield* SettingsService).get()
    const limitTokens = settings.memoryAlwaysLoadedLimit
    const groups = groupNotesForPage(notes, now, limitTokens)
    const sources: ReadonlyMap<string, MemoryNoteSource> = yield* noteSourcesOf(
      notes.flatMap((note) => note.sourceSessionId ?? []),
    )
    const view = (note: Note) => noteView(note, sources, groups.overLimitIds)
    const page: MemoryNotesPage = {
      kind: 'loaded',
      scope,
      folder,
      alwaysLoaded: {
        notes: groups.alwaysLoaded.map(view),
        tokens: groups.alwaysLoadedTokens,
        limitTokens,
        overLimit: groups.overLimitIds.size,
      },
      onDemand: groups.onDemand.map(view),
      expired: groups.expired.map(view),
      ...(skipped === undefined || skipped.length === 0 ? {} : { skippedProviders: skipped }),
    }
    return page
  })
}

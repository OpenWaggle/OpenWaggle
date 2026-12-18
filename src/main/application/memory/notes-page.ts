/**
 * Settings > Memory's list of one set of notes (#622 decision 20): grouped into always loaded,
 * on demand and expired, each note with its estimated tokens and the Session it came from, and
 * Comb's folder for the set. A store that cannot be read is a page that says so, never a failure.
 * A page the user wrote in their vault goes as a short preview of its text, its tokens counted on
 * the whole page: a vault holds thousands of pages, and the list shows two lines of each.
 */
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
import { SettingsService } from '../../services/settings-service'
import { noteSourcesOf } from './note-sources'

const logger = createLogger('memory')

/** Shown when the runtime has no Memory provider, which the Session Host always provides. */
const NO_PROVIDER = 'Memory is not available here.'
/** A user's page reaches the list as this much of its text, more than its two lines show. */
const PAGE_PREVIEW_CHARACTERS = 300
const ELLIPSIS = '…'

/** The start of a user's page, cut at a word, with an ellipsis when it goes on. */
function pagePreview(text: string) {
  if (text.length <= PAGE_PREVIEW_CHARACTERS) return text
  const room = text.slice(0, PAGE_PREVIEW_CHARACTERS - ELLIPSIS.length + 1)
  const space = room.search(/\s\S*$/u)
  return `${(space > 0 ? room.slice(0, space) : room.slice(0, -1)).trimEnd()}${ELLIPSIS}`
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
    ...(note.readOnly === true && note.details !== undefined
      ? { details: pagePreview(note.details) }
      : {}),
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
    const { notes } = listed.success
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
    }
    return page
  })
}

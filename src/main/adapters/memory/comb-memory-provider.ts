/**
 * Comb, the built-in Memory provider (ADR 0085): each store folder is an OKF 0.3 bundle with one
 * Markdown file per Note, named by its ID, plus `index.md` and `log.md` (#622 slice 6). Personal
 * notes and each project's notes are separate stores (`comb-folders.ts`). Expired notes stay in
 * the store until someone deletes them, but `list` leaves them out unless asked and `search`
 * never returns them (decision 23). A store that cannot be reached fails as `unavailable`.
 */
import * as Effect from 'effect/Effect'
import { isNoteExpired, isNoteId, type Note, type NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import {
  type ListNotesRequest,
  MemoryProviderError,
  type MemoryProviderShape,
  type NoteSearchResult,
} from '../../ports/memory-provider'
import { readCombIndex } from './comb-bundle-files'
import { type CombFolderOptions, chosenCombFolders, combStoreFolder } from './comb-folders'
import { type CombStoreContext, deleteCombNotes, readCombNotes, saveCombNote } from './comb-store'
import { listSubfolders, readStoreFile, storeRoot } from './comb-store-files'

const logger = createLogger('comb')

const DEFAULT_SEARCH_LIMIT = 20
const PROJECTS_DIRECTORY = 'projects'

export interface CombMemoryProviderOptions {
  /** Where Personal notes live unless the user chose a folder. */
  readonly personalFolder: string
  /** Holds a default store per project; `projects` beside `personalFolder` when absent. */
  readonly projectsFolder?: string
  readonly chosenFolders?: CombFolderOptions['chosenFolders']
  readonly now?: () => number
}

function unavailable(action: string, folder: string) {
  return (cause: unknown) =>
    cause instanceof MemoryProviderError
      ? cause
      : new MemoryProviderError('unavailable', `Comb could not ${action} in ${folder}.`, { cause })
}

function folderOptions(options: CombMemoryProviderOptions) {
  const folders: CombFolderOptions = {
    personalFolder: options.personalFolder,
    projectsFolder:
      options.projectsFolder ??
      platformPath().join(platformPath().dirname(options.personalFolder), PROJECTS_DIRECTORY),
    ...(options.chosenFolders === undefined ? {} : { chosenFolders: options.chosenFolders }),
  }
  return folders
}

function inStore<T>(
  options: CombMemoryProviderOptions,
  scope: NoteScope,
  action: string,
  run: (context: CombStoreContext) => Promise<T>,
) {
  return Effect.gen(function* () {
    const folder = yield* combStoreFolder(folderOptions(options), scope)
    const context: CombStoreContext = { scope, folder, now: (options.now ?? Date.now)() }
    return yield* Effect.tryPromise({
      try: () => run(context),
      catch: unavailable(action, folder.path),
    })
  })
}

function byExpiry(notes: readonly Note[], expiry: ListNotesRequest['expiry'], now: number) {
  if (expiry === 'all') return notes
  const expired = expiry === 'expired'
  return notes.filter((note) => isNoteExpired(note, now) === expired)
}

function listNotes(options: CombMemoryProviderOptions, request: ListNotesRequest) {
  return inStore(options, request.scope, 'list notes', async (context) => {
    const notes = byExpiry(await readCombNotes(context), request.expiry, context.now)
    const { load } = request
    return load === undefined ? notes : notes.filter((note) => note.load === load)
  })
}

function matchesEveryWord(note: Note, words: readonly string[]) {
  const haystack = `${note.text}\n${note.details ?? ''}`.toLowerCase()
  return words.every((word) => haystack.includes(word))
}

function searchNotes(notes: readonly Note[], query: string, limit: number) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return notes
    .filter((note) => matchesEveryWord(note, words))
    .slice(0, limit)
    .map((note) => ({ note }) satisfies NoteSearchResult)
}

/** The project stores Comb knows: chosen in Settings, or a default one whose index names it. */
function knownProjectScopes(options: CombMemoryProviderOptions) {
  return Effect.gen(function* () {
    const folders = folderOptions(options)
    const chosen = yield* chosenCombFolders(folders)
    const defaults = yield* Effect.tryPromise({
      try: async () => {
        const subfolders = await listSubfolders(folders.projectsFolder)
        const readings = await Promise.all(
          subfolders.map(async (folder) => {
            const root = await storeRoot(folder, false)
            const index = root === null ? null : await readStoreFile(root, 'index.md')
            return index === null ? null : readCombIndex(index)
          }),
        )
        return readings.flatMap((reading) =>
          reading?.kind === 'comb' && reading.scope.kind === 'project' ? [reading.scope] : [],
        )
      },
      catch: unavailable('list project stores', folders.projectsFolder),
    })
    const paths = new Set([
      ...Object.keys(chosen.projects),
      ...defaults.flatMap((scope) => (scope.kind === 'project' ? [scope.projectPath] : [])),
    ])
    return [...paths].map((projectPath) => ({ kind: 'project', projectPath }) satisfies NoteScope)
  })
}

/** One scope's notes from a Session; a project store that cannot be read is skipped and logged. */
function notesFromSession(
  options: CombMemoryProviderOptions,
  scope: NoteScope,
  sourceSessionId: string,
  skipUnavailable: boolean,
) {
  return listNotes(options, { scope, expiry: 'all' }).pipe(
    Effect.map((notes) =>
      notes
        .filter((note) => note.sourceSessionId === sourceSessionId)
        .map((note) => ({ scope, note })),
    ),
    Effect.catch((error) => {
      if (!skipUnavailable) return Effect.fail(error)
      logger.warn('Skipped a project store it could not read', { error: error.message })
      return Effect.succeed([])
    }),
  )
}

export function createCombMemoryProvider(options: CombMemoryProviderOptions) {
  const provider: MemoryProviderShape = {
    kind: 'comb',
    save: (request) =>
      Effect.gen(function* () {
        const { note } = request
        if (!isNoteId(note.id)) {
          return yield* Effect.fail(
            new MemoryProviderError('invalid', `Invalid note ID ${JSON.stringify(note.id)}.`),
          )
        }
        const replaced = yield* inStore(options, request.scope, 'save a note', (context) =>
          saveCombNote(context, note, request.replaces ?? []),
        )
        return { note, replaced }
      }),
    list: (request) => listNotes(options, request).pipe(Effect.map((notes) => ({ notes }))),
    search: (request) =>
      listNotes(options, { scope: request.scope }).pipe(
        Effect.map((notes) => ({
          results: searchNotes(notes, request.query, request.limit ?? DEFAULT_SEARCH_LIMIT),
        })),
      ),
    delete: (request) =>
      inStore(options, request.scope, 'delete notes', (context) =>
        deleteCombNotes(context, request.ids),
      ).pipe(Effect.map((deleted) => ({ deleted }))),
    listBySourceSession: (request) =>
      Effect.gen(function* () {
        const scopes: readonly NoteScope[] = request.scope
          ? [request.scope]
          : [{ kind: 'personal' }, ...(yield* knownProjectScopes(options))]
        const found = yield* Effect.forEach(scopes, (scope) =>
          notesFromSession(
            options,
            scope,
            request.sourceSessionId,
            !request.scope && scope.kind === 'project',
          ),
        )
        return { notes: found.flat() }
      }),
  }
  return provider
}

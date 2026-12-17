/**
 * The Vault provider (ADR 0090, #622 decision 24): Notes over the user's own Obsidian vault, read
 * from its Markdown files directly. Every page of the vault is a note of Personal notes except in
 * left-out folders, hidden folders and project folders, and pages marked `openwaggle: never`.
 * Pages marked `openwaggle: always` load at the start of a Session. The agent writes only its own
 * pages, in its folder (`OpenWaggle/` by default); the user's pages come back read-only. Search is
 * word and meaning search over an index in OpenWaggle's data folder, brought up to date at the
 * start of every operation, and returns each page with the passage that matched.
 *
 * The settings are read at each operation. A vault that is not chosen, missing or unreadable makes
 * every operation fail as `unavailable`; the vault is never created.
 */
import type { MemoryVaultSettings } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { isNoteExpired, isNoteId, type NoteScope } from '../../domain/memory/note'
import {
  type ListNotesRequest,
  MemoryProviderError,
  type MemoryProviderShape,
  type NoteSearchResult,
} from '../../ports/memory-provider'
import { openVaultRoot } from './vault-files'
import type { VaultIndex } from './vault-index'
import type { VaultIndexes } from './vault-indexes'
import { scopeFolders, type VaultLayout, vaultLayout } from './vault-layout'
import type { VaultMeaning } from './vault-meaning'
import { type VaultNote, vaultNotes } from './vault-notes'
import { refreshVaultIndex } from './vault-refresh'
import type { PageHit } from './vault-search'
import { wordSearch } from './vault-search'
import { deleteVaultNotes, saveVaultNote } from './vault-store'

const DEFAULT_SEARCH_LIMIT = 20
/** Reciprocal rank fusion's constant: a page ranked first in one search scores 1/61. */
const FUSION_K = 60

export interface VaultMemoryProviderOptions {
  /** The vault settings, read at each operation. */
  readonly settings: () => Effect.Effect<MemoryVaultSettings, MemoryProviderError>
  readonly indexes: VaultIndexes
  readonly now?: () => number
}

interface VaultContext {
  readonly root: string
  readonly layout: VaultLayout
  readonly settings: MemoryVaultSettings
  readonly index: VaultIndex
  readonly meaning: VaultMeaning | null
  readonly now: number
}

function failure(action: string) {
  return (cause: unknown) =>
    cause instanceof MemoryProviderError
      ? cause
      : new MemoryProviderError('unavailable', `The vault could not ${action}.`, { cause })
}

function inVault<T>(
  options: VaultMemoryProviderOptions,
  action: string,
  run: (context: VaultContext) => Promise<T>,
) {
  return Effect.gen(function* () {
    const settings = yield* options.settings()
    return yield* Effect.tryPromise({
      try: async () => {
        const root = await openVaultRoot(settings.folder)
        const layout = vaultLayout(settings)
        return options.indexes.exclusive(root, async (index, meaning) => {
          await refreshVaultIndex(index, root, layout)
          const now = (options.now ?? Date.now)()
          return run({ root, layout, settings, index, meaning, now })
        })
      },
      catch: failure(action),
    })
  })
}

function notesOf(context: VaultContext, scope: NoteScope) {
  return vaultNotes(context.index.pages, context.layout, scope)
}

function byExpiry(notes: readonly VaultNote[], expiry: ListNotesRequest['expiry'], now: number) {
  if (expiry === 'all') return notes
  const expired = expiry === 'expired'
  return notes.filter((held) => isNoteExpired(held.note, now) === expired)
}

/** Reciprocal rank fusion of word and meaning results; the word passage shows when there is one. */
function fused(word: readonly PageHit[], meaning: readonly PageHit[], limit: number) {
  if (meaning.length === 0) return word.slice(0, limit)
  const scores = new Map<string, { hit: PageHit; score: number }>()
  for (const hits of [word, meaning]) {
    hits.forEach((hit, rank) => {
      const current = scores.get(hit.path)
      const score = (current?.score ?? 0) + 1 / (FUSION_K + rank + 1)
      scores.set(hit.path, { hit: current?.hit ?? hit, score })
    })
  }
  return [...scores.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ hit, score }) => ({ ...hit, score }))
}

async function searchVault(context: VaultContext, scope: NoteScope, query: string, limit: number) {
  const current = new Map(
    byExpiry(notesOf(context, scope), 'current', context.now).map((held) => [held.page.path, held]),
  )
  const input = {
    query,
    folders: scopeFolders(context.layout, scope),
    limit,
    accept: (path: string) => current.has(path),
  }
  const word = wordSearch(context.index.db, input)
  const meaning = (await context.meaning?.search(input)) ?? []
  return fused(word, meaning, limit).flatMap((hit) => {
    const held = current.get(hit.path)
    if (!held) return []
    const result: NoteSearchResult = {
      note: held.note,
      score: hit.score,
      ...(held.note.readOnly && hit.passage ? { passage: hit.passage } : {}),
    }
    return [result]
  })
}

export function createVaultMemoryProvider(options: VaultMemoryProviderOptions) {
  const provider: MemoryProviderShape = {
    kind: 'vault',
    save: (request) =>
      Effect.gen(function* () {
        const { note } = request
        if (!isNoteId(note.id) && note.readOnly !== true) {
          return yield* Effect.fail(
            new MemoryProviderError('invalid', `Invalid note ID ${JSON.stringify(note.id)}.`),
          )
        }
        const replaced = yield* inVault(options, 'save a note', (context) =>
          saveVaultNote(
            {
              root: context.root,
              layout: context.layout,
              scope: request.scope,
              notes: notesOf(context, request.scope),
            },
            note,
            request.replaces ?? [],
          ),
        )
        return { note, replaced }
      }),
    list: (request) =>
      inVault(options, 'list notes', async (context) => {
        const notes = byExpiry(notesOf(context, request.scope), request.expiry, context.now)
          .map((held) => held.note)
          .filter((note) => request.load === undefined || note.load === request.load)
        return { notes }
      }),
    search: (request) =>
      inVault(options, 'search notes', async (context) => ({
        results: await searchVault(
          context,
          request.scope,
          request.query,
          request.limit ?? DEFAULT_SEARCH_LIMIT,
        ),
      })),
    delete: (request) =>
      inVault(options, 'delete notes', async (context) => ({
        deleted: await deleteVaultNotes(
          {
            root: context.root,
            layout: context.layout,
            scope: request.scope,
            notes: notesOf(context, request.scope),
          },
          request.ids,
        ),
      })),
    listBySourceSession: (request) =>
      inVault(options, 'list notes', async (context) => {
        const scopes: readonly NoteScope[] = request.scope
          ? [request.scope]
          : [
              { kind: 'personal' },
              ...Object.keys(context.settings.projects).map(
                (projectPath) => ({ kind: 'project', projectPath }) satisfies NoteScope,
              ),
            ]
        const notes = scopes.flatMap((scope) =>
          notesOf(context, scope)
            .filter((held) => held.note.sourceSessionId === request.sourceSessionId)
            .map((held) => ({ scope, note: held.note })),
        )
        return { notes }
      }),
  }
  return provider
}

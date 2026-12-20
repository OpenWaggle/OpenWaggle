/**
 * The Vault provider's operations (ADR 0093, #622 decision 24), as Promise code over the user's own
 * Obsidian vault, read from its Markdown files directly. Every page of the vault is a note of
 * Personal notes except in left-out folders, hidden folders and project folders, and pages marked
 * `openwaggle: never`. Pages marked `openwaggle: always` load at the start of a Session. The agent
 * writes only its own pages, in its folder (`OpenWaggle/` by default); the user's pages come back
 * read-only. Search is word and meaning search over an index in OpenWaggle's data folder, brought
 * up to date at the start of every operation, and returns each page with the passage that matched.
 *
 * This module is the Vault provider's file in a built app (memory-vault-module-file.ts); the main
 * bundle's provider (vault-memory-provider.ts) reads the settings and runs these as Effects. A vault
 * that is not chosen, missing or unreadable fails every operation; the vault is never created.
 */
import type { MemoryVaultSettings } from '@shared/types/memory'
import { isNoteExpired, type NoteId, type NoteScope } from '../../domain/memory/note'
import type {
  DeleteNotesRequest,
  ListNotesBySourceSessionRequest,
  ListNotesRequest,
  NoteSearchResult,
  SaveNoteRequest,
  SearchNotesRequest,
} from '../../ports/memory-provider'
import { openVaultRoot } from './vault-files'
import type { VaultIndex } from './vault-index'
import type { VaultDataFiles, VaultIndexes } from './vault-indexes'
import { scopeFolders, type VaultLayout, vaultLayout } from './vault-layout'
import type { VaultMeaning } from './vault-meaning'
import { noteWithPage, type VaultNote, vaultNotes } from './vault-notes'
import { refreshVaultIndex } from './vault-refresh'
import type { PageHit } from './vault-search'
import { wordSearch } from './vault-search'
import { deleteVaultNotes, saveVaultNote } from './vault-store'

const DEFAULT_SEARCH_LIMIT = 20
/** Reciprocal rank fusion's constant: a page ranked first in one search scores 1/61. */
const FUSION_K = 60

export interface VaultOperationsOptions {
  readonly indexes: VaultIndexes
  readonly now?: () => number
}

interface VaultContext {
  readonly root: string
  readonly layout: VaultLayout
  readonly settings: MemoryVaultSettings
  readonly index: VaultIndex
  readonly meaning: VaultMeaning | null
  /** The vault's write lock and page backup, in OpenWaggle's data folder beside the index. */
  readonly files: VaultDataFiles
  readonly now: number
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

async function searchVault(context: VaultContext, request: SearchNotesRequest) {
  const { scope, query } = request
  const limit = request.limit ?? DEFAULT_SEARCH_LIMIT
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
      note: noteWithPage(held, bodyOf(context)),
      score: hit.score,
      ...(held.note.readOnly && hit.passage ? { passage: hit.passage } : {}),
    }
    return [result]
  })
}

function bodyOf(context: VaultContext) {
  return (path: string) => context.index.bodyOf(path)
}

function storeContext(context: VaultContext, scope: NoteScope) {
  return {
    root: context.root,
    bodyOf: bodyOf(context),
    writeLock: context.files.writeLock,
    pageBackup: context.files.pageBackup,
    layout: context.layout,
    scope,
    notes: notesOf(context, scope),
  }
}

/** The Notes of the sets a source Session's notes can be in: Personal notes and the mapped projects. */
function bySourceSession(context: VaultContext, request: ListNotesBySourceSessionRequest) {
  const scopes: readonly NoteScope[] = request.scope
    ? [request.scope]
    : [
        { kind: 'personal' },
        ...Object.keys(context.settings.projects).map(
          (projectPath) => ({ kind: 'project', projectPath }) satisfies NoteScope,
        ),
      ]
  return scopes.flatMap((scope) =>
    notesOf(context, scope)
      .filter((held) => held.note.sourceSessionId === request.sourceSessionId)
      .map((held) => ({ scope, note: held.note })),
  )
}

export function createVaultOperations(options: VaultOperationsOptions) {
  async function inVault<T>(
    settings: MemoryVaultSettings,
    run: (context: VaultContext) => T | Promise<T>,
  ) {
    const root = await openVaultRoot(settings.folder)
    const layout = vaultLayout(settings)
    return options.indexes.exclusive(root, async (index, meaning, files) => {
      await refreshVaultIndex(index, root, layout)
      const now = (options.now ?? Date.now)()
      return run({ root, layout, settings, index, meaning, files, now })
    })
  }

  return {
    /** Saves the note; returns the IDs of the agent pages it replaced. */
    save: (settings: MemoryVaultSettings, request: SaveNoteRequest) =>
      inVault(settings, (context) =>
        saveVaultNote(storeContext(context, request.scope), request.note, request.replaces ?? []),
      ),
    list: (settings: MemoryVaultSettings, request: ListNotesRequest) =>
      inVault(settings, (context) => ({
        // Filtered first, so a list of the pinned pages reads only their text.
        notes: byExpiry(notesOf(context, request.scope), request.expiry, context.now)
          .filter((held) => request.load === undefined || held.note.load === request.load)
          .map((held) => noteWithPage(held, bodyOf(context))),
      })),
    search: (settings: MemoryVaultSettings, request: SearchNotesRequest) =>
      inVault(settings, async (context) => ({ results: await searchVault(context, request) })),
    delete: (settings: MemoryVaultSettings, request: DeleteNotesRequest) =>
      inVault(settings, async (context) => ({
        deleted: await deleteVaultNotes(storeContext(context, request.scope), request.ids),
      })),
    listBySourceSession: (
      settings: MemoryVaultSettings,
      request: ListNotesBySourceSessionRequest,
    ) => inVault(settings, (context) => ({ notes: bySourceSession(context, request) })),
  } satisfies VaultOperations
}

/** What the Vault provider's file does for the main bundle's provider, one call per operation. */
export interface VaultOperations {
  readonly save: (settings: MemoryVaultSettings, request: SaveNoteRequest) => Promise<NoteId[]>
  readonly list: (
    settings: MemoryVaultSettings,
    request: ListNotesRequest,
  ) => Promise<{ readonly notes: readonly VaultNote['note'][] }>
  readonly search: (
    settings: MemoryVaultSettings,
    request: SearchNotesRequest,
  ) => Promise<{ readonly results: readonly NoteSearchResult[] }>
  readonly delete: (
    settings: MemoryVaultSettings,
    request: DeleteNotesRequest,
  ) => Promise<{ readonly deleted: readonly NoteId[] }>
  readonly listBySourceSession: (
    settings: MemoryVaultSettings,
    request: ListNotesBySourceSessionRequest,
  ) => Promise<{
    readonly notes: readonly { readonly scope: NoteScope; readonly note: VaultNote['note'] }[]
  }>
}

import type { NoteLoadKind } from '@shared/types/memory'
import { Context, type Effect } from 'effect'
import type { Note, NoteId, NoteScope } from '../domain/memory/note'

/**
 * Why a Memory provider refused or failed an operation. `unavailable`: the store cannot be reached
 * now (a missing folder, a stopped server); the Run carries on without notes. `invalid`: the
 * request itself was refused, such as a note the provider cannot store.
 */
export class MemoryProviderError extends Error {
  readonly reason: 'unavailable' | 'invalid'

  constructor(reason: MemoryProviderError['reason'], message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'MemoryProviderError'
    this.reason = reason
  }
}

export interface SaveNoteRequest {
  readonly scope: NoteScope
  /** Added when its ID is new, replaced when the scope already holds a note with that ID. */
  readonly note: Note
  /**
   * Notes this one corrects or merges, removed in the same save. A save may name none; a removal
   * that saves nothing is `delete`.
   */
  readonly replaces?: readonly NoteId[]
  /**
   * The scope the note moves from, such as a Project note moved to Personal notes: it held the
   * note with this ID there, as OpenWaggle read it. A provider may ignore it; OpenWaggle's secret
   * scrubbing compares the note against it.
   */
  readonly movedFrom?: NoteScope
}

export interface SaveNoteReceipt {
  readonly note: Note
  /** The notes `replaces` named that the scope held and no longer holds. */
  readonly replaced: readonly NoteId[]
}

export interface ListNotesRequest {
  readonly scope: NoteScope
  /** Only notes of this kind; absent lists every note. A Session opening asks only for `always`. */
  readonly load?: NoteLoadKind
  /**
   * Which notes by expiry (decision 23): `current`, the default, leaves out notes whose
   * `expiresAt` has passed, so no Session loads them; `expired` lists only those, for the notes
   * page; `all` lists both.
   */
  readonly expiry?: 'current' | 'expired' | 'all'
}

export interface SearchNotesRequest {
  readonly scope: NoteScope
  /** The words the agent chose to search for, already scrubbed of secrets by OpenWaggle. */
  readonly query: string
  readonly limit?: number
}

export interface NoteSearchResult {
  readonly note: Note
  /** The provider's own ranking, higher first; no meaning across providers. */
  readonly score?: number
  /**
   * The part of a long note or page that matched, such as one section of a vault page; absent
   * when the note's text is the match.
   */
  readonly passage?: string
}

export interface DeleteNotesRequest {
  readonly scope: NoteScope
  readonly ids: readonly NoteId[]
}

export interface ListNotesBySourceSessionRequest {
  readonly sourceSessionId: string
  /** Absent searches every scope the provider holds. */
  readonly scope?: NoteScope
}

/**
 * What kind of provider stores the notes: the built-in Comb, the built-in Vault provider over the
 * user's Obsidian vault (decision 24), one an extension package registers, or a mapped MCP server
 * (decision 5). Usage statistics report it (decision 18).
 */
export type MemoryProviderKind = 'comb' | 'vault' | 'extension' | 'mcp'

/**
 * Storage for Notes, and nothing else (#622 decisions 5 and 13): OpenWaggle decides when notes
 * load, who may save, how many always load and what leaves the computer. Comb and the Vault
 * provider are built in; an extension package or a mapped MCP server can implement the same five
 * operations. A provider may hold notes the agent cannot change, such as the user's own vault
 * pages: they come back `readOnly`, and a save or delete that would change one fails as `invalid`.
 * The operations follow the Open Memory Protocol's remember, recall, lookup and forget where that
 * costs nothing (decision 8). Results are notes, never errors, for what the scope does not hold.
 */
export interface MemoryProviderShape {
  readonly kind: MemoryProviderKind
  /** Add a note, or replace one with the same ID, and remove what it `replaces`. */
  readonly save: (request: SaveNoteRequest) => Effect.Effect<SaveNoteReceipt, MemoryProviderError>
  /** Every note of the scope, or of one load kind, oldest first. */
  readonly list: (
    request: ListNotesRequest,
  ) => Effect.Effect<{ readonly notes: readonly Note[] }, MemoryProviderError>
  /** Notes that match the query, best first, leaving out expired ones. Ranking is the provider's own. */
  readonly search: (
    request: SearchNotesRequest,
  ) => Effect.Effect<{ readonly results: readonly NoteSearchResult[] }, MemoryProviderError>
  /** Remove notes; IDs the scope does not hold are left out of `deleted`. */
  readonly delete: (
    request: DeleteNotesRequest,
  ) => Effect.Effect<{ readonly deleted: readonly NoteId[] }, MemoryProviderError>
  /** The notes one Session saved, for the delete-Session confirmation (decision 9). */
  readonly listBySourceSession: (
    request: ListNotesBySourceSessionRequest,
  ) => Effect.Effect<
    { readonly notes: readonly { readonly scope: NoteScope; readonly note: Note }[] },
    MemoryProviderError
  >
}

/**
 * The active Memory provider; one at a time (decision 5). Optional: application code looks it up
 * with `Effect.serviceOption`, so a runtime or test without it gets no Memory.
 */
export class MemoryProvider extends Context.Service<MemoryProvider, MemoryProviderShape>()(
  '@openwaggle/MemoryProvider',
) {}

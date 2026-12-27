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

/** Why a provider refused, in words the person and the agent may read; undefined otherwise. */
export function memoryRefusalOf(error: Error | null) {
  return error instanceof MemoryProviderError && error.reason === 'invalid'
    ? error.message
    : undefined
}

/**
 * A write an extension's provider refused in its own words (`MemoryProviderRefusedError` in the
 * SDK). Its message names the provider and gives the reason, cleaned and bounded, so it may be shown
 * to the person and the agent. The reason is the extension's text: a Run that reads it has read
 * outside content (ADR 0088).
 */
export class MemoryProviderRefusal extends MemoryProviderError {
  constructor(message: string, options?: ErrorOptions) {
    super('invalid', message, options)
    this.name = 'MemoryProviderRefusal'
  }
}

export interface DeleteNotesReceipt {
  readonly deleted: readonly NoteId[]
  /** Why other named notes stayed: their provider failed, while another removed its own. */
  readonly failure?: MemoryProviderError
}

/** Why a save left notes it replaces in another provider, as one error; undefined when none stayed. */
export function unremovedFailure(receipt: Pick<SaveNoteReceipt, 'unremoved' | 'unremovedReasons'>) {
  if (receipt.unremoved === undefined || receipt.unremoved.length === 0) return undefined
  return receipt.unremovedReasons === undefined
    ? new MemoryProviderError('unavailable', 'A replaced note could not be removed.')
    : new MemoryProviderRefusal(receipt.unremovedReasons.join(' '))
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
  /**
   * Where a new note goes when several providers run (ADR 0097): a provider key. Absent, a note
   * whose ID names a provider goes there and a new one to the write destination.
   */
  readonly providerKey?: string
  /**
   * The note's ID was just made, so no provider holds it yet. Absent, a save of a Comb-style ID to
   * another destination first asks Comb whether it holds that note (an edit of one, or a record
   * from before).
   */
  readonly newNote?: true
}

/** What a save would need, to be checked before anything asks the user (ADR 0097). */
export interface SaveTargetRequest {
  readonly scope: NoteScope
  /** The provider the save names; absent, the write destination. */
  readonly providerKey?: string
  /** Notes the save replaces; the providers that hold them must be writable too. */
  readonly replaces?: readonly NoteId[]
}

export interface SaveNoteReceipt {
  readonly note: Note
  /** The notes `replaces` named that the scope held and no longer holds. */
  readonly replaced: readonly NoteId[]
  /**
   * Notes `replaces` named in another provider that could not be removed after the new note was
   * saved (ADR 0097). Absent when every replaced note was removed.
   */
  readonly unremoved?: readonly NoteId[]
  /** Why, for the providers that refused with a reason (`MemoryProviderRefusal`). */
  readonly unremovedReasons?: readonly string[]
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
  /** Only the notes of this provider, by key; absent lists every provider that is on. */
  readonly providerKey?: string
}

/**
 * A provider left out of a list or search that went on without it (ADR 0097): it failed, was too
 * slow, or is not ready. The rest still answer.
 */
export interface SkippedMemoryProvider {
  readonly providerKey: string
  readonly name: string
  readonly reason: string
}

export interface SearchNotesRequest {
  readonly scope: NoteScope
  /** The words the agent chose to search for, already scrubbed of secrets by OpenWaggle. */
  readonly query: string
  readonly limit?: number
  /** Only this provider, by key; absent searches every provider that is on. */
  readonly providerKey?: string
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

/** Pin a note (always loaded) or unpin it (on demand) without changing anything else. */
export interface SetNoteLoadRequest {
  readonly scope: NoteScope
  readonly id: NoteId
  readonly load: NoteLoadKind
}

export interface ListNotesBySourceSessionRequest {
  readonly sourceSessionId: string
  /** Absent searches every scope the provider holds. */
  readonly scope?: NoteScope
}

/**
 * What kind of provider stores the notes: the built-in Comb, one an extension package registers, or
 * a mapped MCP server (decision 5). Usage statistics report it (decision 18).
 */
export type MemoryProviderKind = 'comb' | 'extension' | 'mcp'

/**
 * Storage for Notes, and nothing else (#622 decisions 5 and 13): OpenWaggle decides when notes
 * load, who may save, how many always load and what leaves the computer. Comb is the built-in
 * provider; an extension package or a mapped MCP server can implement the same five operations.
 * A provider may hold notes the agent cannot change (`readOnly`): a save or delete that would
 * change one fails as `invalid` (ADR 0097).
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
  ) => Effect.Effect<
    { readonly notes: readonly Note[]; readonly skipped?: readonly SkippedMemoryProvider[] },
    MemoryProviderError
  >
  /** Notes that match the query, best first, leaving out expired ones. Ranking is the provider's own. */
  readonly search: (request: SearchNotesRequest) => Effect.Effect<
    {
      readonly results: readonly NoteSearchResult[]
      readonly skipped?: readonly SkippedMemoryProvider[]
    },
    MemoryProviderError
  >
  /** Remove notes; IDs the scope does not hold are left out of `deleted`. */
  readonly delete: (
    request: DeleteNotesRequest,
  ) => Effect.Effect<DeleteNotesReceipt, MemoryProviderError>
  /** The notes one Session saved, for the delete-Session confirmation (decision 9). */
  readonly listBySourceSession: (
    request: ListNotesBySourceSessionRequest,
  ) => Effect.Effect<
    { readonly notes: readonly { readonly scope: NoteScope; readonly note: Note }[] },
    MemoryProviderError
  >
  /**
   * Pin or unpin one note. Optional: without it OpenWaggle saves the note with the new load kind.
   * A read-only note can be pinned only through it (ADR 0097).
   */
  readonly setLoad?: (request: SetNoteLoadRequest) => Effect.Effect<void, MemoryProviderError>
  /**
   * Fails with the real reason when a save with these arguments could not be written: the provider
   * it names, or the write destination, is unknown, not running, read-only or does not keep the
   * scope. Optional: a provider that is only Comb has nothing to check. `save_note` asks before it
   * asks the user, so a person is never asked to approve a save that cannot happen.
   */
  readonly checkSaveTarget?: (
    request: SaveTargetRequest,
  ) => Effect.Effect<void, MemoryProviderError>
}

/**
 * The Memory provider every caller uses (ADR 0097): Comb and every extension provider that is on,
 * merged by OpenWaggle's coordinator, so one list reads them all and a save goes to the write
 * destination. Optional: application code looks it up with `Effect.serviceOption`, so a runtime
 * or test without it gets no Memory.
 */
export class MemoryProvider extends Context.Service<MemoryProvider, MemoryProviderShape>()(
  '@openwaggle/MemoryProvider',
) {}

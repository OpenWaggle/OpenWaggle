/**
 * Memory provider contract for OpenWaggle extensions (ADR 0097).
 *
 * Extensions register Memory providers dynamically at run time from their `trusted.main` module
 * through `context.sdk.memory.registerProvider(...)`, and may also declare static metadata under
 * `contributions.memoryProviders` in `openwaggle.extension.json`. All operations use plain async
 * TypeScript functions with no Effect dependency.
 */

export type MemoryProviderStorageKind = 'local' | 'cloud'

export type MemoryProviderScopeKind = 'personal' | 'project'

export type MemoryProviderScope =
  | { readonly kind: 'personal' }
  | { readonly kind: 'project'; readonly projectPath: string }

export type MemoryNoteLoadKind = 'always' | 'on-demand'

export type MemoryNoteAuthor = 'agent' | 'user'

export type MemoryNoteExpiryFilter = 'current' | 'expired' | 'all'

/**
 * A Note returned by a Memory provider. Only `id` and `text` are required; OpenWaggle fills
 * sensible defaults for omitted fields (such as `load: 'on-demand'`).
 */
export interface MemoryProviderReadNote {
  /** Provider-owned non-empty string identifier for this note. */
  readonly id: string
  /** One-line note text shown to the agent and in the Memory page. */
  readonly text: string
  /** Longer supporting details for the note. */
  readonly details?: string
  /** Whether the note always loads at Session start or only on search. Defaults to `'on-demand'`. */
  readonly load?: MemoryNoteLoadKind
  /** Epoch milliseconds when this note stops applying. */
  readonly expiresAt?: number
  /** The OpenWaggle Session ID that saved this note, when known. */
  readonly sourceSessionId?: string
  /** External source label (for example an imported file or vault path). */
  readonly importedFrom?: string
  /** Epoch milliseconds when the note was created. */
  readonly createdAt?: number
  /** Epoch milliseconds when the note was last updated. */
  readonly updatedAt?: number
  /** Who wrote the note's current text: the agent or the user. */
  readonly generatedBy?: MemoryNoteAuthor
  /** Epoch milliseconds when the user confirmed this note. */
  readonly confirmedByUserAt?: number
  /** Marks an individual note as read-only even when served by a read-write provider. */
  readonly readOnly?: true
  /** Optional provider folder or grouping label shown in the Memory page. */
  readonly folder?: string
  /**
   * Optional link that opens the source note: an `https:` link opens in the user's browser. A link
   * with a scheme the manifest declares in `openUrlSchemes` (`obsidian://open?vault=…&file=…`)
   * opens in the app that handles it, once the user allows that scheme for this extension. Any
   * other scheme is dropped, and the note shows no link.
   */
  readonly openUrl?: string
}

/** A Note passed by OpenWaggle when saving to a read-write Memory provider. */
export interface MemoryProviderWriteNote {
  /** Note ID chosen by OpenWaggle, or an existing provider ID when updating a note in place. */
  readonly id: string
  /** One-line note text. */
  readonly text: string
  /** Longer supporting details for the note. */
  readonly details?: string
  /** Whether the note always loads at Session start or is searched on demand. */
  readonly load: MemoryNoteLoadKind
  /** Epoch milliseconds when this note stops applying. */
  readonly expiresAt?: number
  /** The OpenWaggle Session ID that saved this note; omitted for notes written in Settings. */
  readonly sourceSessionId?: string
  /** External source label preserved across imports or migrations. */
  readonly importedFrom?: string
  /** Epoch milliseconds when the note was created. */
  readonly createdAt: number
  /** Epoch milliseconds when the note was last updated. */
  readonly updatedAt: number
  /** Who wrote the note's current text: the agent or the user. */
  readonly generatedBy: MemoryNoteAuthor
  /** Epoch milliseconds when the user confirmed this note. */
  readonly confirmedByUserAt?: number
}

export interface MemoryProviderListNotesRequest {
  readonly scope: MemoryProviderScope
  /** Filter by load kind; omitted lists both `'always'` and `'on-demand'`. */
  readonly load?: MemoryNoteLoadKind
  /** Filter by expiry; defaults to `'current'` (excludes expired notes). */
  readonly expiry?: MemoryNoteExpiryFilter
  /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export interface MemoryProviderListNotesResult {
  readonly notes: readonly MemoryProviderReadNote[]
}

export interface MemoryProviderSearchNotesRequest {
  readonly scope: MemoryProviderScope
  /** Search words, already scrubbed of secrets by OpenWaggle. */
  readonly query: string
  /** Maximum number of results to return. */
  readonly limit?: number
  /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export interface MemoryProviderSearchResult {
  readonly note: MemoryProviderReadNote
  /** Provider-specific relevance score (higher is more relevant). */
  readonly score?: number
  /** Optional matching excerpt or passage for long documents such as vault notes. */
  readonly passage?: string
}

export interface MemoryProviderSearchNotesResult {
  readonly results: readonly MemoryProviderSearchResult[]
}

export interface MemoryProviderSaveNoteRequest {
  readonly scope: MemoryProviderScope
  /** Added when its ID is new; full replace when the scope already holds a note with that ID. */
  readonly note: MemoryProviderWriteNote
  /** Note IDs this save replaces or merges, removed in the same operation. */
  readonly replaces?: readonly string[]
  /** Previous scope when moving a note between scopes (for example Project to Personal). */
  readonly movedFrom?: MemoryProviderScope
  /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export interface MemoryProviderSaveNoteResult {
  readonly note: MemoryProviderReadNote
  /** The IDs from `replaces` that existed in the scope and were removed. */
  readonly replaced: readonly string[]
}

export interface MemoryProviderDeleteNotesRequest {
  readonly scope: MemoryProviderScope
  readonly ids: readonly string[]
  /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export interface MemoryProviderDeleteNotesResult {
  /** The IDs from `ids` that existed in the scope and were removed. */
  readonly deleted: readonly string[]
}

export interface MemoryProviderListBySourceSessionRequest {
  readonly sourceSessionId: string
  /** Optional scope filter; omitted searches every scope the provider holds. */
  readonly scope?: MemoryProviderScope
  /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export interface MemoryProviderScopedNote {
  readonly scope: MemoryProviderScope
  readonly note: MemoryProviderReadNote
}

export interface MemoryProviderListBySourceSessionResult {
  readonly notes: readonly MemoryProviderScopedNote[]
}

export interface MemoryProviderSetLoadRequest {
  readonly scope: MemoryProviderScope
  readonly id: string
  readonly load: MemoryNoteLoadKind
  /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
  readonly signal: AbortSignal
}

export type MemoryProviderStatus =
  | { readonly state: 'ready' }
  | { readonly state: 'needs-setup'; readonly message: string }
  | { readonly state: 'unavailable'; readonly message: string }

export interface MemoryProviderBaseDefinition {
  /** Stable provider ID within the extension; matches `contributions.memoryProviders[].id` if declared. */
  readonly id: string
  /** Display name shown in Settings > Memory and provider badges. */
  readonly name: string
  /** Short description shown in Settings > Memory. */
  readonly description?: string
  /** Whether the provider stores notes locally or in a cloud service. */
  readonly storageKind: MemoryProviderStorageKind
  /** Memory scopes supported by this provider (`'personal'`, `'project'`, or both). */
  readonly scopes: readonly MemoryProviderScopeKind[]
  /** Optional settings section contribution ID from this extension to link from Settings > Memory. */
  readonly settingsSectionId?: string
  /** List notes in a scope. */
  readonly list: (request: MemoryProviderListNotesRequest) => Promise<MemoryProviderListNotesResult>
  /** Search notes in a scope, best match first, leaving out expired notes. */
  readonly search: (
    request: MemoryProviderSearchNotesRequest,
  ) => Promise<MemoryProviderSearchNotesResult>
  /**
   * Optional: list notes saved from a specific Session. When omitted, OpenWaggle falls back to
   * scanning `list` across active scopes.
   */
  readonly listBySourceSession?: (
    request: MemoryProviderListBySourceSessionRequest,
  ) => Promise<MemoryProviderListBySourceSessionResult>
  /**
   * Optional: pin or unpin a note. When omitted, read-only or not, OpenWaggle stores pins
   * host-side and never rewrites the note through `save` to pin it. Throw a
   * `MemoryProviderRefusedError` to refuse with a reason the user reads.
   */
  readonly setLoad?: (request: MemoryProviderSetLoadRequest) => Promise<void>
  /**
   * Optional: report whether the provider is ready, needs setup, or is unavailable. When omitted,
   * OpenWaggle treats the provider as ready until an operation fails.
   */
  readonly getStatus?: () => Promise<MemoryProviderStatus>
}

export interface ReadOnlyMemoryProviderDefinition extends MemoryProviderBaseDefinition {
  readonly readOnly: true
  readonly save?: never
  readonly delete?: never
}

export interface ReadWriteMemoryProviderDefinition extends MemoryProviderBaseDefinition {
  readonly readOnly?: false
  /**
   * Add a note, or full-replace an existing note with the same ID, and atomically remove `replaces`.
   * Throw a `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
   */
  readonly save: (request: MemoryProviderSaveNoteRequest) => Promise<MemoryProviderSaveNoteResult>
  /**
   * Delete notes by ID from a scope. Missing IDs are omitted from `deleted`. Throw a
   * `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
   */
  readonly delete: (
    request: MemoryProviderDeleteNotesRequest,
  ) => Promise<MemoryProviderDeleteNotesResult>
}

export type MemoryProviderDefinition =
  | ReadOnlyMemoryProviderDefinition
  | ReadWriteMemoryProviderDefinition

/** Runtime Memory namespace passed on `context.sdk.memory` to `trusted.main` extensions. */
export interface ExtensionMemorySdk {
  /**
   * Register a Memory provider for this extension. Returns an unsubscribe function; calling it
   * (or deactivating the extension) unregisters the provider.
   */
  readonly registerProvider: (definition: MemoryProviderDefinition) => () => void
  /**
   * Tell OpenWaggle that notes changed outside a tool call (for example from a file watcher), so
   * Settings > Memory reads its providers and notes again. An open Session sees the new notes at
   * its next Run or search; the notes loaded at its start do not change. Omit `providerId` to
   * notify for every provider registered by this extension.
   */
  readonly notifyChanged: (providerId?: string) => void
}

/**
 * `context.sdk.memory` in a frame (a settings section, side panel or any other contribution that
 * runs in the window). A frame cannot register a provider, but it can tell OpenWaggle that notes
 * changed, for example after a settings action edited them.
 */
export interface ExtensionMemoryNotifierSdk {
  /**
   * Tell OpenWaggle that this extension's notes changed, so active views and open Sessions can
   * refresh. Omit `providerId` to notify for every provider this extension registered. It reaches
   * only this extension's own providers, so no other extension's `providerId` can be named.
   *
   * Allowed for any extension whose manifest declares `contributions.memoryProviders`, with no
   * `capabilities` entry. For any other extension it throws `ExtensionCapabilityError` with the
   * code `undeclared-capability`. Resolves once the Host has accepted the call; a provider that
   * is not running yet is skipped.
   */
  readonly notifyChanged: (providerId?: string) => Promise<void>
}

/**
 * Returns a Memory provider definition unchanged, preserving its exact read-only or read-write
 * type and checking its shape at compile time.
 */
export function defineMemoryProvider<const TProvider extends MemoryProviderDefinition>(
  provider: TProvider,
) {
  return provider
}

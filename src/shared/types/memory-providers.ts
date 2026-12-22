/**
 * Settings > Memory's providers (ADR 0097): Comb and the extension Memory providers, which are on,
 * and where new notes are saved. Served by the Session Host (`memory:list-providers`,
 * `memory:update-providers`).
 */

/**
 * Whether a provider can answer now. `not-running`: a manifest declares it, but its extension has
 * not registered it (stopped, off, or still starting).
 */
export type MemoryProviderStatusView =
  | { readonly state: 'ready' }
  | { readonly state: 'needs-setup'; readonly message: string }
  | { readonly state: 'unavailable'; readonly message: string }
  | { readonly state: 'not-running' }

/** One provider as Settings lists it. */
export interface MemoryProviderView {
  /** `comb`, or `ext:<extensionId>/<providerId>`. */
  readonly key: string
  readonly name: string
  readonly description?: string
  /** The extension that provides it; absent for Comb. */
  readonly extensionId?: string
  /** The name of that extension, for "Extension by <name>"; absent for Comb. */
  readonly extensionName?: string
  /** Whether its extension registered it at run time; Comb always is. */
  readonly registered: boolean
  readonly status: MemoryProviderStatusView
  /** Its notes can be read and searched but never saved, edited or deleted. */
  readonly readOnly: boolean
  readonly storageKind: 'local' | 'cloud'
  readonly scopes: readonly ('personal' | 'project')[]
  /** The person turned it on: Comb is on unless turned off, an extension provider off until on. */
  readonly enabled: boolean
  /** New notes are saved here. */
  readonly isDestination: boolean
  /** The extension's Settings section that sets it up. */
  readonly settingsSectionId?: string
}

export interface MemoryProvidersPage {
  /** Comb first, then extension providers by name. */
  readonly providers: readonly MemoryProviderView[]
  readonly saveDestination: string
}

/** A change Settings asks for: turn a provider on or off, or save new notes to another. */
export type MemoryProvidersUpdate =
  | { readonly operation: 'set-enabled'; readonly providerKey: string; readonly enabled: boolean }
  | { readonly operation: 'set-destination'; readonly providerKey: string }

export type MemoryProvidersUpdateResult =
  | { readonly kind: 'done'; readonly page: MemoryProvidersPage }
  /** Nothing changed, and why, in a sentence for the person. */
  | { readonly kind: 'refused'; readonly message: string }

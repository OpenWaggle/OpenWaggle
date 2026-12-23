/**
 * The Memory providers OpenWaggle runs together (ADR 0097): Comb and every extension provider the
 * person turned on. Each reaches the coordinator as a `CoordinatedMemoryProvider`, already speaking
 * OpenWaggle's note model (qualified IDs, attribution, read-only marks, scrubbed text, timeouts);
 * the coordinator merges and routes between them and is what `MemoryProvider` serves.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import type { MemoryProviderStatusView } from '@shared/types/memory-providers'
import { Context, type Effect } from 'effect'
import type { NoteScope } from '../domain/memory/note'
import type { DeclaredExtensionMemoryProvider } from './extension-host-capabilities'
import type { MemoryProviderError, MemoryProviderShape } from './memory-provider'

export type MemoryProviderStorageKind = 'local' | 'cloud'
export type MemoryProviderScopeKind = NoteScope['kind']

/** One provider as the coordinator runs it. */
export interface CoordinatedMemoryProvider {
  /** `comb`, or `ext:<extensionId>/<providerId>`. */
  readonly key: string
  readonly name: string
  readonly description?: string
  /** The extension that registered it; absent for Comb. */
  readonly extensionId?: string
  /** The name of that extension, as its manifest gives it; absent for Comb. */
  readonly extensionName?: string
  /**
   * The schemes besides https its extension's manifest lets note links use (`openUrlSchemes`,
   * Q53); absent for Comb and for an extension that declares none.
   */
  readonly openUrlSchemes?: readonly string[]
  /** Every note is read-only and nothing can be saved to it. */
  readonly readOnly: boolean
  readonly storageKind: MemoryProviderStorageKind
  readonly scopes: readonly MemoryProviderScopeKind[]
  /** The extension's Settings section that sets the provider up. */
  readonly settingsSectionId?: string
  /**
   * The project whose extension registered it: only Sessions of that project are offered it. Absent
   * for Comb and for a provider a global extension registered, which every Session is offered.
   */
  readonly projectPath?: string
  readonly provider: MemoryProviderShape
  /** Whether it is ready; never fails. A provider that reports nothing is ready. */
  readonly status: () => Effect.Effect<MemoryProviderStatusView>
}

/** What the Settings page and the note tools read about the providers. */
export interface MemoryProviderDirectoryShape {
  /** Comb and every registered extension provider, on or off. */
  readonly registered: () => Effect.Effect<readonly CoordinatedMemoryProvider[]>
  /** The providers that are on and usable now, Comb first; the note tools offer a choice of them. */
  readonly enabled: () => Effect.Effect<readonly CoordinatedMemoryProvider[], MemoryProviderError>
}

/**
 * The Session an operation runs for (ADR 0097). A provider a project's own extension registered is
 * offered only to Sessions of that project, so a Run's Memory is wrapped to say which project it
 * is (`withSessionProject`); an operation with no Session, such as Settings or a copy, sees every
 * provider. A Chat has no project.
 */
export class MemorySessionProject extends Context.Service<
  MemorySessionProject,
  { readonly projectPath: string | null }
>()('@openwaggle/MemorySessionProject') {}

/**
 * The providers behind `MemoryProvider`, for the Settings page and the note tools' `provider`
 * parameter. Optional, like `MemoryProvider`.
 */
export class MemoryProviderDirectory extends Context.Service<
  MemoryProviderDirectory,
  MemoryProviderDirectoryShape
>()('@openwaggle/MemoryProviderDirectory') {}

/**
 * The extension Memory providers manifests declare (`contributions.memoryProviders`), so Settings
 * can show one before its extension runs. Optional: without it Settings lists only providers that
 * registered.
 */
export class DeclaredMemoryProviderCatalog extends Context.Service<
  DeclaredMemoryProviderCatalog,
  { readonly listDeclared: () => Effect.Effect<readonly DeclaredExtensionMemoryProvider[]> }
>()('@openwaggle/DeclaredMemoryProviderCatalog') {}

/**
 * Pins OpenWaggle keeps itself for a provider that cannot pin a note (ADR 0097), keyed by provider,
 * set and the provider's own note ID; stored in Settings.
 */
export interface MemoryHostPinsShape {
  /** Each pinned or unpinned note of the provider, by set key, then raw note ID. */
  readonly read: (
    providerKey: string,
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyMap<string, NoteLoadKind>>, MemoryProviderError>
  readonly write: (
    providerKey: string,
    scope: NoteScope,
    rawId: string,
    load: NoteLoadKind,
  ) => Effect.Effect<void, MemoryProviderError>
  /**
   * Forgets the pins of notes the provider no longer holds: every pin in the set whose raw note ID
   * is not in `existingRawIds`. A provider whose notes come and go (a vault) would otherwise leave
   * a pin behind for each note it lost, forever.
   */
  readonly prune: (
    providerKey: string,
    scope: NoteScope,
    existingRawIds: ReadonlySet<string>,
  ) => Effect.Effect<void, MemoryProviderError>
}

/** The set key host pins use: `personal`, or `project:<projectPath>`. */
export function memoryPinSetKey(scope: NoteScope) {
  return scope.kind === 'personal' ? 'personal' : `project:${scope.projectPath}`
}

/**
 * Slice 20's hook for a cloud provider's consent (ADR 0083): whether notes and search words may
 * reach it. Without one, a cloud provider the person turned on is used.
 */
export interface MemoryCloudConsentShape {
  readonly allows: (provider: {
    readonly key: string
    readonly name: string
    readonly storageKind: 'cloud'
  }) => Effect.Effect<boolean>
}

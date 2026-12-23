import type {
  ExtensionEmbeddingsEmbedRequest,
  ExtensionEmbeddingsEmbedResult,
  ExtensionEmbeddingsInfo,
  ExtensionMemoryProviderContribution,
  ExtensionSqliteMigrateResult,
  ExtensionSqliteMigration,
  ExtensionSqliteParams,
  ExtensionSqliteRow,
  ExtensionSqliteRunResult,
  ExtensionSqliteStatement,
  MemoryProviderDefinition,
} from '@openwaggle/extension-sdk'
import type { ExtensionPackageScopeKind as ExtensionPackageScope } from '@shared/types/extension-package-scope'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { ExtensionSqliteHostError } from '../errors'
import type { ExtensionPackageScope as DiscoveredExtensionPackageScope } from '../extensions/types'

export interface ExtensionEmbeddingsHostShape {
  /** Whether the local model can embed now; never starts a model run and never fails. */
  readonly info: () => EffectType<ExtensionEmbeddingsInfo>
  /** Embeds when the model is ready, otherwise answers with why it is not; never fails. */
  readonly embed: (
    request: ExtensionEmbeddingsEmbedRequest,
  ) => EffectType<ExtensionEmbeddingsEmbedResult>
}

/**
 * OpenWaggle's local embedding model for `openwaggle.embeddings` (ADR 0097), shared with Session
 * discovery. Optional in runtimes that do not run extensions.
 */
export class ExtensionEmbeddingsHost extends Context.Service<
  ExtensionEmbeddingsHost,
  ExtensionEmbeddingsHostShape
>()('@openwaggle/ExtensionEmbeddingsHost') {}

/** The extension package a database belongs to; two packages never share a handle or a file. */
export interface ExtensionSqliteOwner {
  readonly extensionId: string
  readonly packageScope: DiscoveredExtensionPackageScope
}

interface ExtensionSqliteHandleInput {
  readonly owner: ExtensionSqliteOwner
  readonly databaseId: string
}

export interface ExtensionSqliteStatementInput extends ExtensionSqliteHandleInput {
  readonly sql: string
  readonly params?: ExtensionSqliteParams
}

export interface ExtensionSqliteOpened {
  readonly databaseId: string
  readonly name: string
}

export interface ExtensionSqliteHostShape {
  readonly open: (input: {
    readonly owner: ExtensionSqliteOwner
    readonly name: string
  }) => EffectType<ExtensionSqliteOpened, ExtensionSqliteHostError>
  readonly query: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<readonly ExtensionSqliteRow[], ExtensionSqliteHostError>
  readonly get: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<ExtensionSqliteRow | null, ExtensionSqliteHostError>
  readonly run: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<ExtensionSqliteRunResult, ExtensionSqliteHostError>
  readonly transaction: (
    input: ExtensionSqliteHandleInput & {
      readonly statements: readonly ExtensionSqliteStatement[]
    },
  ) => EffectType<readonly ExtensionSqliteRunResult[], ExtensionSqliteHostError>
  readonly migrate: (
    input: ExtensionSqliteHandleInput & {
      readonly migrations: readonly ExtensionSqliteMigration[]
    },
  ) => EffectType<ExtensionSqliteMigrateResult, ExtensionSqliteHostError>
  readonly close: (input: ExtensionSqliteHandleInput) => EffectType<void, ExtensionSqliteHostError>
  /** Closes every open database of the package; the extension stopped or was removed. */
  readonly closeAllForOwner: (owner: ExtensionSqliteOwner) => EffectType<void>
}

/**
 * Host-managed SQLite databases for `openwaggle.sqlite` (ADR 0097): one file per extension package
 * and name, opened with the Host's own SQLite library so an extension ships no native addon.
 * Optional in runtimes that do not run extensions.
 */
export class ExtensionSqliteHost extends Context.Service<
  ExtensionSqliteHost,
  ExtensionSqliteHostShape
>()('@openwaggle/ExtensionSqliteHost') {}

/** Stable identifier for an extension-registered Memory provider (ADR 0097). */
export function extensionMemoryProviderKey(extensionId: string, providerId: string) {
  return `ext:${extensionId}/${providerId}`
}

/** A Memory provider currently registered by an active `trusted.main` extension. */
export interface RegisteredExtensionMemoryProvider {
  readonly key: string
  readonly extensionId: string
  readonly extensionName: string
  readonly providerId: string
  readonly packageScope: ExtensionPackageScope
  readonly projectPath?: string
  readonly definition: MemoryProviderDefinition
  /** The schemes besides https the extension's manifest declares in `openUrlSchemes` (Q53). */
  readonly openUrlSchemes?: readonly string[]
}

/** Static metadata declared in `openwaggle.extension.json` under `contributions.memoryProviders`. */
export interface DeclaredExtensionMemoryProvider {
  readonly key: string
  readonly extensionId: string
  readonly extensionName: string
  readonly packageScope: ExtensionPackageScope
  readonly projectPath?: string
  readonly manifestEntry: ExtensionMemoryProviderContribution
}

export interface ExtensionMemoryProviderChangeEvent {
  readonly kind: 'registered' | 'unregistered' | 'notes-changed'
  readonly key?: string
  readonly extensionId: string
}

export interface ExtensionMemoryProviderRegistryShape {
  readonly register: (provider: RegisteredExtensionMemoryProvider) => () => void
  readonly unregisterForExtension: (
    extensionId: string,
    packageScope?: ExtensionPackageScope,
    projectPath?: string,
  ) => void
  readonly notifyChanged: (extensionId: string, providerId?: string) => void
  readonly get: (key: string) => RegisteredExtensionMemoryProvider | null
  readonly listRegistered: () => readonly RegisteredExtensionMemoryProvider[]
  readonly subscribe: (listener: (event: ExtensionMemoryProviderChangeEvent) => void) => () => void
}

/**
 * In-memory registry of Memory providers registered by active `trusted.main` extensions
 * (ADR 0097). Optional in tests and runtimes that do not run extensions.
 */
export class ExtensionMemoryProviderRegistry extends Context.Service<
  ExtensionMemoryProviderRegistry,
  ExtensionMemoryProviderRegistryShape
>()('@openwaggle/ExtensionMemoryProviderRegistry') {}

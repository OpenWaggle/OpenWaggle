import * as Layer from 'effect/Layer'
import { BetterSqliteExtensionSqliteHostLive } from './adapters/extensions/better-sqlite-extension-sqlite-host'
import {
  InMemoryExtensionMemoryProviderRegistryLive,
  SessionEmbeddingExtensionEmbeddingsHostLive,
} from './adapters/extensions/extension-host-capability-adapters'
import { FilesystemExtensionPackageDiscoveryLive } from './adapters/filesystem-extension-manager-service'
import { MemoryServicesLive } from './adapters/memory/memory-live'
import { DeclaredMemoryProviderCatalogLive } from './adapters/memory/memory-providers-live'
import { SqliteExtensionStorageRepositoryLive } from './adapters/sqlite-extension-storage-repository'
import { PlatformServicesLive } from './platform/platform-services'
import { AppDatabaseLive } from './services/database-service'

/**
 * What extensions reach through the broker and `context.sdk`: their storage, and the Host's
 * databases, embedding model and Memory provider registry (ADR 0097). One value, so the app
 * layer and the active-project service share one instance of each.
 */
export const ExtensionHostServicesLive = Layer.mergeAll(
  SqliteExtensionStorageRepositoryLive.pipe(Layer.provide(AppDatabaseLive)),
  BetterSqliteExtensionSqliteHostLive.pipe(Layer.provide(PlatformServicesLive)),
  SessionEmbeddingExtensionEmbeddingsHostLive,
  InMemoryExtensionMemoryProviderRegistryLive,
)

/**
 * Memory with the extension Memory providers (ADR 0097): the registry the running extensions
 * register in, the same instance `ExtensionHostServicesLive` gives them, and the providers their
 * manifests declare. One value, so the app layer and the Run executor share one instance.
 */
export const MemoryWithExtensionProvidersLive = Layer.mergeAll(
  MemoryServicesLive,
  DeclaredMemoryProviderCatalogLive,
).pipe(
  Layer.provide(
    Layer.mergeAll(
      InMemoryExtensionMemoryProviderRegistryLive,
      FilesystemExtensionPackageDiscoveryLive,
    ),
  ),
)

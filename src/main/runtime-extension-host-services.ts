import * as Layer from 'effect/Layer'
import { BetterSqliteExtensionSqliteHostLive } from './adapters/extensions/better-sqlite-extension-sqlite-host'
import { InMemoryExtensionMemoryProviderRegistryLive } from './adapters/extensions/in-memory-extension-memory-provider-registry'
import { SessionEmbeddingExtensionEmbeddingsHostLive } from './adapters/extensions/session-embedding-extension-embeddings-host'
import { SqliteExtensionStorageRepositoryLive } from './adapters/sqlite-extension-storage-repository'
import { PlatformServicesLive } from './platform/platform-services'
import { AppDatabaseLive } from './services/database-service'

/**
 * What extensions reach through the broker and `context.sdk`: their storage, and the Host's
 * databases, embedding model and Memory provider registry (ADR 0097). One value, so the app
 * layer and the active-project service share one instance of each: the same open databases and
 * the same registered providers.
 */
export const ExtensionHostServicesLive = Layer.mergeAll(
  SqliteExtensionStorageRepositoryLive.pipe(Layer.provide(AppDatabaseLive)),
  BetterSqliteExtensionSqliteHostLive.pipe(Layer.provide(PlatformServicesLive)),
  SessionEmbeddingExtensionEmbeddingsHostLive,
  InMemoryExtensionMemoryProviderRegistryLive,
)

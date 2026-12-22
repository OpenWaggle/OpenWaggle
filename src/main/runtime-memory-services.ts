import * as Layer from 'effect/Layer'
import { InMemoryExtensionMemoryProviderRegistryLive } from './adapters/extensions/in-memory-extension-memory-provider-registry'
import { FilesystemExtensionPackageDiscoveryLive } from './adapters/filesystem-extension-manager-service'
import { DeclaredMemoryProviderCatalogLive } from './adapters/memory/declared-memory-providers'
import { MemoryServicesLive } from './adapters/memory/memory-live'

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

/**
 * The Memory providers installed extensions declare in their manifests
 * (`contributions.memoryProviders`, ADR 0097), so Settings > Memory lists one whose extension is
 * not running yet. Reads the extension folders as they are, with no build; a discovery that fails
 * lists none and logs why, since the running providers still come from the registry.
 */
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { DiscoveredExtensionPackage } from '../../extensions/types'
import { createLogger } from '../../logger'
import {
  type DeclaredExtensionMemoryProvider,
  extensionMemoryProviderKey,
} from '../../ports/extension-memory-provider-registry'
import { ExtensionPackageDiscovery } from '../../ports/extension-manager-service'
import { DeclaredMemoryProviderCatalog } from '../../ports/memory-providers'

const logger = createLogger('memory')

/** Every provider each package's manifest declares. */
export function declaredMemoryProviders(packages: readonly DiscoveredExtensionPackage[]) {
  return packages.flatMap((extension) => {
    const manifest = extension.manifest
    if (manifest === null) return []
    return (manifest.contributions?.memoryProviders ?? []).map((entry) => {
      const declared: DeclaredExtensionMemoryProvider = {
        key: extensionMemoryProviderKey(manifest.id, entry.id),
        extensionId: manifest.id,
        extensionName: manifest.name,
        packageScope: extension.scope.kind,
        ...(extension.scope.kind === 'project' ? { projectPath: extension.scope.projectPath } : {}),
        manifestEntry: entry,
      }
      return declared
    })
  })
}

/** The providers the extensions installed for every project declare. */
export const DeclaredMemoryProviderCatalogLive = Layer.effect(
  DeclaredMemoryProviderCatalog,
  Effect.gen(function* () {
    const discovery = yield* ExtensionPackageDiscovery
    return {
      listDeclared: () =>
        discovery.listPackages({ projectPath: null }).pipe(
          Effect.map(declaredMemoryProviders),
          Effect.catch((error) =>
            Effect.sync(() => {
              logger.warn('The declared Memory providers could not be read', {
                error: error.message,
              })
              const none: readonly DeclaredExtensionMemoryProvider[] = []
              return none
            }),
          ),
        ),
    }
  }),
)

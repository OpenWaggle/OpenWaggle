import * as Layer from 'effect/Layer'
import {
  ExtensionMemoryProviderRegistry,
  type ExtensionMemoryProviderChangeEvent,
  type ExtensionMemoryProviderRegistryShape,
  extensionMemoryProviderKey,
  type RegisteredExtensionMemoryProvider,
} from '../../ports/extension-memory-provider-registry'

function belongsTo(
  provider: RegisteredExtensionMemoryProvider,
  extensionId: string,
  packageScope: string | undefined,
  projectPath: string | undefined,
) {
  return (
    provider.extensionId === extensionId &&
    (packageScope === undefined || provider.packageScope === packageScope) &&
    (projectPath === undefined || provider.projectPath === projectPath)
  )
}

function samePackageScope(
  a: RegisteredExtensionMemoryProvider,
  b: RegisteredExtensionMemoryProvider,
) {
  return (
    a.extensionId === b.extensionId &&
    a.packageScope === b.packageScope &&
    a.projectPath === b.projectPath
  )
}

function scopeLabel(provider: RegisteredExtensionMemoryProvider) {
  return provider.packageScope === 'project' && provider.projectPath !== undefined
    ? `project "${provider.projectPath}"`
    : 'global scope'
}

/**
 * The Memory providers of the running `trusted.main` extensions (ADR 0097), in registration order.
 * A package registers again under the same key after a reload: the new one replaces the old.
 */
export function makeInMemoryExtensionMemoryProviderRegistry() {
  const providers = new Map<string, RegisteredExtensionMemoryProvider>()
  const listeners = new Set<(event: ExtensionMemoryProviderChangeEvent) => void>()

  const emit = (event: ExtensionMemoryProviderChangeEvent) => {
    // One listener's failure must not stop the others or the registration that raised the event.
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch {
        // The listener owns its error handling; the registry only isolates it.
      }
    }
  }

  const remove = (provider: RegisteredExtensionMemoryProvider) => {
    if (providers.get(provider.key) !== provider) return
    providers.delete(provider.key)
    emit({ kind: 'unregistered', key: provider.key, extensionId: provider.extensionId })
  }

  const registry: ExtensionMemoryProviderRegistryShape = {
    register: (provider) => {
      const existing = providers.get(provider.key)
      if (existing !== undefined) {
        if (!samePackageScope(existing, provider)) {
          throw new Error(
            `Memory provider "${provider.key}" is already registered from ${scopeLabel(existing)} and cannot be replaced from ${scopeLabel(provider)}.`,
          )
        }
        providers.delete(existing.key)
        emit({ kind: 'unregistered', key: existing.key, extensionId: existing.extensionId })
      }
      providers.set(provider.key, provider)
      emit({ kind: 'registered', key: provider.key, extensionId: provider.extensionId })
      return () => remove(provider)
    },
    unregisterForExtension: (extensionId, packageScope, projectPath) => {
      for (const provider of [...providers.values()]) {
        if (belongsTo(provider, extensionId, packageScope, projectPath)) remove(provider)
      }
    },
    notifyChanged: (extensionId, providerId) => {
      const keys =
        providerId === undefined
          ? [...providers.values()]
              .filter((provider) => provider.extensionId === extensionId)
              .map((provider) => provider.key)
          : [extensionMemoryProviderKey(extensionId, providerId)].filter((key) =>
              providers.has(key),
            )
      for (const key of keys) emit({ kind: 'notes-changed', key, extensionId })
    },
    get: (key) => providers.get(key) ?? null,
    listRegistered: () => [...providers.values()],
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return registry
}

export const InMemoryExtensionMemoryProviderRegistryLive = Layer.sync(
  ExtensionMemoryProviderRegistry,
  () => ExtensionMemoryProviderRegistry.of(makeInMemoryExtensionMemoryProviderRegistry()),
)

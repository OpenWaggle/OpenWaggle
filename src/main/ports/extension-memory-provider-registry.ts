import type {
  ExtensionMemoryProviderContribution,
  MemoryProviderDefinition,
} from '@openwaggle/extension-sdk'
import type { ExtensionPackageScopeKind as ExtensionPackageScope } from '@shared/types/extension-package-scope'
import { Context } from 'effect'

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

import type { ExtensionMemorySdk, MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { extensionMemoryProviderContributionSchema } from '@openwaggle/extension-sdk/internal/manifest-contributions'
import { safeDecodeUnknown } from '@shared/schema'
import {
  type ExtensionMemoryProviderRegistryShape,
  extensionMemoryProviderKey,
} from '../ports/extension-memory-provider-registry'
import type { DiscoveredExtensionPackage } from './types'

function isFunction(value: unknown) {
  return typeof value === 'function'
}

function fieldOf(definition: object, name: string) {
  const value: unknown = Reflect.get(definition, name)
  return value
}

/** The fields of a definition that a manifest's `contributions.memoryProviders` entry also has. */
const DECLARED_FIELDS = [
  'id',
  'name',
  'description',
  'storageKind',
  'scopes',
  'readOnly',
  'settingsSectionId',
] as const

function declaredFieldsOf(definition: object) {
  const declared: Record<string, unknown> = {}
  for (const field of DECLARED_FIELDS) {
    const value = fieldOf(definition, field)
    if (value !== undefined) declared[field] = value
  }
  return declared
}

/**
 * The refusal of a definition an extension passed to `registerProvider`, or `null`. TypeScript
 * checked authors; this guards the ones who are not (ADR 0097): the fields a manifest entry has
 * (an `id` of lowercase letters, digits, dots, underscores, dashes and slashes, so no `:` or
 * whitespace, a `name`, a `storageKind`, a non-empty `scopes` list of `personal` and `project`,
 * and a boolean `readOnly`), `list` and `search`, and `save` and `delete` unless the provider is
 * `readOnly: true`.
 */
export function memoryProviderDefinitionProblem(definition: unknown) {
  if (typeof definition !== 'object' || definition === null) {
    return 'A Memory provider definition must be an object.'
  }
  const id = fieldOf(definition, 'id')
  if (typeof id !== 'string' || id.trim().length === 0) {
    return 'A Memory provider needs a non-empty string id.'
  }
  const name = fieldOf(definition, 'name')
  if (typeof name !== 'string' || name.trim().length === 0) {
    return `Memory provider "${id}" needs a non-empty name.`
  }
  const declared = safeDecodeUnknown(
    extensionMemoryProviderContributionSchema,
    declaredFieldsOf(definition),
  )
  if (!declared.success) {
    return `Memory provider "${id}" is invalid: ${declared.issues.join('; ')}`
  }
  const missingRead = ['list', 'search'].filter(
    (method) => !isFunction(fieldOf(definition, method)),
  )
  if (missingRead.length > 0) {
    return `Memory provider "${id}" must implement ${missingRead.join(' and ')}.`
  }
  if (fieldOf(definition, 'readOnly') === true) return null
  const missingWrite = ['save', 'delete'].filter(
    (method) => !isFunction(fieldOf(definition, method)),
  )
  return missingWrite.length === 0
    ? null
    : `Memory provider "${id}" is read-write, so it must implement ${missingWrite.join(' and ')} (or set readOnly: true).`
}

/**
 * `context.sdk.memory` of one running `trusted.main` extension. `dispose` unregisters every
 * provider it registered and makes later calls do nothing, so a provider an extension registers
 * after it stopped never appears.
 */
export function createTrustedMainMemorySdk(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly registry: ExtensionMemoryProviderRegistryShape
}) {
  const { extensionPackage, registry } = input
  const unsubscribes = new Set<() => void>()
  let disposed = false

  const sdk: ExtensionMemorySdk = {
    registerProvider: (definition: MemoryProviderDefinition) => {
      const problem = memoryProviderDefinitionProblem(definition)
      if (problem !== null) throw new Error(problem)
      if (disposed) return () => undefined
      const unregister = registry.register({
        key: extensionMemoryProviderKey(extensionPackage.id, definition.id),
        extensionId: extensionPackage.id,
        extensionName: extensionPackage.manifest?.name ?? extensionPackage.id,
        providerId: definition.id,
        packageScope: extensionPackage.scope.kind,
        ...(extensionPackage.scope.kind === 'project'
          ? { projectPath: extensionPackage.scope.projectPath }
          : {}),
        definition,
      })
      const unsubscribe = () => {
        unsubscribes.delete(unsubscribe)
        unregister()
      }
      unsubscribes.add(unsubscribe)
      return unsubscribe
    },
    notifyChanged: (providerId) => {
      if (!disposed) registry.notifyChanged(extensionPackage.id, providerId)
    },
  }

  const dispose = () => {
    disposed = true
    for (const unsubscribe of [...unsubscribes]) unsubscribe()
  }
  return { sdk, dispose }
}

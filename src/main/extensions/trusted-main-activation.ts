import { partitionOpenUrlSchemes } from '@openwaggle/extension-sdk/internal/open-url-scheme'
import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { extensionMemoryProviderContributionSchema } from '@openwaggle/extension-sdk/internal/manifest-contributions'
import {
  createExtensionMainBrokerSdkFromInvoke,
  type ExtensionMemorySdk,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import { safeDecodeUnknown } from '@shared/schema'
import {
  createTrustedMainNetworkPolicy,
  runWithTrustedMainNetworkPolicy,
} from '../adapters/extension-egress/trusted-main-network-egress'
import { env, readEnvironmentVariables } from '../env'
import { appLifecycle } from '../host-shell/app-lifecycle'
import {
  type ExtensionMemoryProviderRegistryShape,
  extensionMemoryProviderKey,
} from '../ports/extension-host-capabilities'
import {
  importTrustedMainExtensionModule,
  TRUSTED_MAIN_CONTRIBUTION_ID,
  TrustedMainAutomationDisabledError,
  type TrustedMainExtensionContext,
  type TrustedMainExtensionModuleLoader,
} from './trusted-main-runtime'
import { trustedMainAutomationFolder } from './trusted-main-automation-folders'
import type { DiscoveredExtensionPackage } from './types'

function isFunction(value: unknown) {
  return typeof value === 'function'
}

function fieldOf(definition: object, name: string) {
  const value: unknown = Reflect.get(definition, name)
  return value
}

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
  return Object.fromEntries(
    DECLARED_FIELDS.map((field) => [field, fieldOf(definition, field)] as const).filter(
      ([, value]) => value !== undefined,
    ),
  )
}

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

export function createTrustedMainMemorySdk(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly registry: ExtensionMemoryProviderRegistryShape
}) {
  const { extensionPackage, registry } = input
  // Only the schemes on the SDK's allow list; the manifest loader warned about the rest.
  const declaredSchemes = extensionPackage.manifest?.openUrlSchemes
  const openUrlSchemes =
    declaredSchemes === undefined ? undefined : partitionOpenUrlSchemes(declaredSchemes).opened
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
        ...(openUrlSchemes === undefined ? {} : { openUrlSchemes }),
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

export function createTrustedMainExtensionContext(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
  readonly transport: ExtensionBrokerTransport
  readonly memory?: ExtensionMemorySdk
}) {
  const manifest = input.extensionPackage.manifest
  const invoke: ExtensionSdkInvoke = (request) =>
    input.transport({
      extensionId: input.extensionPackage.id,
      contributionId: TRUSTED_MAIN_CONTRIBUTION_ID,
      capability: request.capability,
      method: request.method,
      scope: request.scope,
      ...(request.payload !== undefined ? { payload: request.payload } : {}),
    })

  return {
    extension: {
      id: input.extensionPackage.id,
      name: manifest?.name ?? input.extensionPackage.id,
      version: manifest?.version ?? '',
      packagePath: input.extensionPackage.packagePath,
      scope: input.extensionPackage.scope,
      contentHash: input.contentHash,
    },
    sdk: createExtensionMainBrokerSdkFromInvoke(
      invoke,
      input.memory !== undefined ? { memory: input.memory } : {},
    ),
  } satisfies TrustedMainExtensionContext
}

export async function activateTrustedMainExtension(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
  readonly transport: ExtensionBrokerTransport
  readonly loadModule?: TrustedMainExtensionModuleLoader
  readonly memoryRegistry?: ExtensionMemoryProviderRegistryShape
}) {
  // Automation runs no main-process extension code, except a folder install from a folder hidden
  // QA names in a development build (ADR 0102).
  if (
    env.OPENWAGGLE_AUTOMATION === '1' &&
    (await trustedMainAutomationFolder({
      extensionPackage: input.extensionPackage,
      listedFolders: readEnvironmentVariables(['OPENWAGGLE_AUTOMATION_TRUSTED_MAIN'])
        .OPENWAGGLE_AUTOMATION_TRUSTED_MAIN,
      isPackaged: () => appLifecycle.isPackaged(),
    })) === null
  ) {
    throw new TrustedMainAutomationDisabledError(input.extensionPackage.id)
  }
  const loader = input.loadModule ?? importTrustedMainExtensionModule
  const networkPolicy = createTrustedMainNetworkPolicy(input.extensionPackage)
  const loaded = await runWithTrustedMainNetworkPolicy(networkPolicy, () =>
    loader(input.extensionPackage, input.contentHash),
  )
  const memory =
    input.memoryRegistry === undefined
      ? null
      : createTrustedMainMemorySdk({
          extensionPackage: input.extensionPackage,
          registry: input.memoryRegistry,
        })
  try {
    const cleanup = await runWithTrustedMainNetworkPolicy(networkPolicy, () => {
      const context = createTrustedMainExtensionContext({
        extensionPackage: input.extensionPackage,
        contentHash: input.contentHash,
        transport: input.transport,
        ...(memory !== null ? { memory: memory.sdk } : {}),
      })
      return loaded.module.activate(context)
    })
    if (cleanup !== undefined && typeof cleanup !== 'function') {
      throw new Error(
        'Trusted main extension activate(context) must return a cleanup function or void.',
      )
    }

    return {
      entryPath: loaded.entryPath,
      cleanup:
        cleanup === undefined && memory === null
          ? null
          : async () => {
              try {
                if (cleanup !== undefined) {
                  await runWithTrustedMainNetworkPolicy(networkPolicy, () => cleanup())
                }
              } finally {
                memory?.dispose()
              }
            },
    }
  } catch (error) {
    memory?.dispose()
    throw error
  }
}

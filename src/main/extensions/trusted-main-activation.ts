import {
  createExtensionMainBrokerSdkFromInvoke,
  type ExtensionMemorySdk,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import {
  createTrustedMainNetworkPolicy,
  runWithTrustedMainNetworkPolicy,
} from '../adapters/extension-egress/trusted-main-network-egress'
import { env, readEnvironmentVariables } from '../env'
import { appLifecycle } from '../host-shell/app-lifecycle'
import type { ExtensionMemoryProviderRegistryShape } from '../ports/extension-memory-provider-registry'
import {
  importTrustedMainExtensionModule,
  TRUSTED_MAIN_CONTRIBUTION_ID,
  TrustedMainAutomationDisabledError,
  type TrustedMainExtensionContext,
  type TrustedMainExtensionModuleLoader,
} from './trusted-main-runtime'
import { trustedMainAutomationFolder } from './trusted-main-automation-folders'
import { createTrustedMainMemorySdk } from './trusted-main-memory-sdk'
import type { DiscoveredExtensionPackage } from './types'

export function createTrustedMainExtensionContext(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
  readonly transport: ExtensionBrokerTransport
  /** `context.sdk.memory`: absent where the runtime has no Memory provider registry. */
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
    // `sqlite` and `embeddings` are always there: the broker answers a call whose capability
    // the manifest does not declare with `undeclared-capability`.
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
  /** Where the extension's Memory providers register; without it `context.sdk.memory` is absent. */
  readonly memoryRegistry?: ExtensionMemoryProviderRegistryShape
}) {
  // Automation runs no main-process extension code, except a folder install from a folder hidden
  // QA names in a development build (ADR 0101).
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
                // The providers go even when the extension's own cleanup throws.
                memory?.dispose()
              }
            },
    }
  } catch (error) {
    // An activation that failed leaves no provider behind.
    memory?.dispose()
    throw error
  }
}

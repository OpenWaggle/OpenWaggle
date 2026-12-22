import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import type { ExtensionMemorySdk } from '../memory.js'
import { createExtensionEmbeddingsSdk } from './embeddings-sdk.js'
import { createExtensionMemoryNotifierSdk } from './memory-sdk.js'
import { createOpenWaggleSdk } from './openwaggle-sdk.js'
import { createRuntimeContributionSdk } from './runtime-sdk.js'
import type {
  CreateOpenWaggleSdkOptions,
  ExtensionBrokerSdk,
  ExtensionBrokerTransport,
  ExtensionMainBrokerSdk,
  ExtensionSdkIdentity,
  ExtensionSdkInvoke,
  ExtensionSdkInvokeRequest,
} from '../sdk-types.js'
import { createExtensionSqliteSdk } from './sqlite-sdk.js'
import { createPackageStorageSdk } from './storage-sdk.js'
import type { ExtensionInvokeInput } from '../types.js'

// Typed as a value: inferred, the declarations would spell out the object `ExtensionInvokeInput`
// names.
export const toInvokeInput: (
  identity: ExtensionSdkIdentity,
  request: ExtensionSdkInvokeRequest,
) => ExtensionInvokeInput = (identity, request) => ({
  extensionId: identity.extensionId,
  contributionId: identity.contributionId,
  capability: request.capability,
  method: request.method,
  scope: request.scope,
  ...(request.payload !== undefined ? { payload: request.payload } : {}),
})

function createBrokerSdkCapabilities(
  invoke: ExtensionSdkInvoke,
  options: CreateOpenWaggleSdkOptions,
) {
  return {
    invoke,
    hostContext: {
      getScope: (scope) =>
        invoke({
          capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.HOST_CONTEXT,
          method: OPENWAGGLE_EXTENSION_BROKER.METHOD.GET_SCOPE,
          scope,
          payload: {},
        }),
    },
    storage: createPackageStorageSdk(invoke),
    openWaggle: createOpenWaggleSdk(invoke, options),
    runtime: createRuntimeContributionSdk(invoke),
    sqlite: createExtensionSqliteSdk(invoke),
    embeddings: createExtensionEmbeddingsSdk(invoke),
  } satisfies Omit<ExtensionBrokerSdk, 'memory'>
}

/** The broker SDK of a frame; its `memory` brokers `notifyChanged` to the Host. */
export function createExtensionBrokerSdkFromInvoke(
  invoke: ExtensionSdkInvoke,
  options: CreateOpenWaggleSdkOptions = {},
) {
  const sdk: ExtensionBrokerSdk = {
    ...createBrokerSdkCapabilities(invoke, options),
    memory: createExtensionMemoryNotifierSdk(invoke),
  }
  return sdk
}

/**
 * The broker SDK of a `trusted.main` module. Its `memory` is the in-process one the Host built
 * over its provider registry, and is left out when the Host has none.
 */
export function createExtensionMainBrokerSdkFromInvoke(
  invoke: ExtensionSdkInvoke,
  options: CreateOpenWaggleSdkOptions & { readonly memory?: ExtensionMemorySdk } = {},
) {
  const { memory, ...sdkOptions } = options
  const sdk: ExtensionMainBrokerSdk = {
    ...createBrokerSdkCapabilities(invoke, sdkOptions),
    ...(memory !== undefined ? { memory } : {}),
  }
  return sdk
}

export function createExtensionBrokerSdk(
  transport: ExtensionBrokerTransport,
  identity: ExtensionSdkIdentity,
  options: CreateOpenWaggleSdkOptions = {},
) {
  const invoke: ExtensionSdkInvoke = (request) => transport(toInvokeInput(identity, request))

  return createExtensionBrokerSdkFromInvoke(invoke, options)
}

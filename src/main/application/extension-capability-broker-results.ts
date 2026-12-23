import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import * as Effect from 'effect/Effect'
import type { DiscoveredExtensionPackage, ExtensionPackageScope } from '../extensions/types'
import { auditedFailure, auditedSuccess } from './extension-capability-broker-audit'
import { routeDocsCapability } from './extension-capability-broker-docs'
import {
  routeEmbeddingsCapability,
  routeMemoryCapability,
} from './extension-capability-broker-host-capabilities'
import {
  contributionEntryDeclaresCapability,
  contributionEntryDeclaresMethod,
  hostContextPayloadIsValid,
} from './extension-capability-broker-model'
import {
  routeActionCapability,
  routeSettingsCapability,
  routeStateCapability,
} from './extension-capability-broker-openwaggle'
import { routeSessionResourceCapability } from './extension-capability-broker-resources'
import { routeRuntimeContributionCapability } from './extension-capability-broker-runtime'
import { routeSqliteCapability } from './extension-capability-broker-sqlite'
import { routeStorageCapability } from './extension-capability-broker-storage-dispatch'
import {
  findManifestCapabilityDeclaration,
  getDeclaredScopes,
  methodIsDeclared,
} from './extension-contribution-authorization-model'
import {
  EXTENSION_PACKAGE_MUTATION_CAPABILITY_REJECTION,
  isExtensionPackageMutationCapability,
} from './extension-package-mutation-guard'

export function routeAuthorizedInvocation(input: {
  readonly invocation: ExtensionInvokeInput
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly packageScope: ExtensionPackageScope
  readonly declaredScopes: readonly (typeof OPENWAGGLE_EXTENSION.CAPABILITY_SCOPES)[number][]
  readonly timestamp: number
}) {
  if (isExtensionPackageMutationCapability(input.invocation.capability)) {
    return auditedFailure({
      invocation: input.invocation,
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNSUPPORTED_CAPABILITY,
      message: EXTENSION_PACKAGE_MUTATION_CAPABILITY_REJECTION,
      timestamp: input.timestamp,
    })
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STORAGE) {
    return routeStorageCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STATE) {
    return routeStateCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.ACTIONS) {
    return routeActionCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SETTINGS) {
    return routeSettingsCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.DOCS) {
    return routeDocsCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.RUNTIME) {
    return routeRuntimeContributionCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.RESOURCES) {
    return routeSessionResourceCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE) {
    return routeSqliteCapability(input)
  }

  if (input.invocation.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.EMBEDDINGS) {
    return routeEmbeddingsCapability(input)
  }

  if (input.invocation.capability !== OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.HOST_CONTEXT) {
    return auditedFailure({
      invocation: input.invocation,
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNSUPPORTED_CAPABILITY,
      message: `Capability "${input.invocation.capability}" is not implemented by the broker foundation.`,
      timestamp: input.timestamp,
    })
  }

  if (input.invocation.method !== OPENWAGGLE_EXTENSION_BROKER.METHOD.GET_SCOPE) {
    return auditedFailure({
      invocation: input.invocation,
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNSUPPORTED_METHOD,
      message: `Method "${input.invocation.method}" is not implemented for capability "${input.invocation.capability}".`,
      timestamp: input.timestamp,
    })
  }

  if (!hostContextPayloadIsValid(input.invocation.payload)) {
    return auditedFailure({
      invocation: input.invocation,
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
      message: 'The host context capability expects an empty object payload.',
      timestamp: input.timestamp,
    })
  }

  return auditedSuccess({
    invocation: input.invocation,
    timestamp: input.timestamp,
    value: {
      extensionId: input.invocation.extensionId,
      contributionId: input.invocation.contributionId,
      capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.HOST_CONTEXT,
      method: OPENWAGGLE_EXTENSION_BROKER.METHOD.GET_SCOPE,
      scope: input.invocation.scope,
      declaredScopes: input.declaredScopes,
    },
  })
}

export function routeDeclaredInvocation(input: {
  readonly invocation: ExtensionInvokeInput
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly entry: ExtensionContributionRegistryEntry | null
  readonly timestamp: number
}) {
  const { invocation, extensionPackage, entry, timestamp } = input
  const { CAPABILITY, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER
  return Effect.gen(function* () {
    if (invocation.capability === CAPABILITY.MEMORY) {
      return yield* routeMemoryCapability({ invocation, extensionPackage, timestamp })
    }

    const declaration = findManifestCapabilityDeclaration({
      manifest: extensionPackage.manifest,
      capability: invocation.capability,
    })
    if (!declaration || !contributionEntryDeclaresCapability({ entry, invocation })) {
      return yield* auditedFailure({
        invocation,
        code: FAILURE_CODE.UNDECLARED_CAPABILITY,
        message: `Capability "${invocation.capability}" is not declared for contribution "${invocation.contributionId}".`,
        timestamp,
      })
    }

    if (
      !contributionEntryDeclaresMethod({ entry, invocation }) ||
      !methodIsDeclared(declaration, invocation.method)
    ) {
      return yield* auditedFailure({
        invocation,
        code: FAILURE_CODE.UNDECLARED_METHOD,
        message: `Method "${invocation.method}" is not declared for capability "${invocation.capability}".`,
        timestamp,
      })
    }

    const declaredScopes = getDeclaredScopes(declaration)
    if (!declaredScopes.includes(invocation.scope.kind)) {
      return yield* auditedFailure({
        invocation,
        code: FAILURE_CODE.UNDECLARED_SCOPE,
        message: `Scope "${invocation.scope.kind}" is not declared for capability "${invocation.capability}".`,
        timestamp,
      })
    }

    return yield* routeAuthorizedInvocation({
      invocation,
      extensionPackage,
      packageScope: extensionPackage.scope,
      declaredScopes,
      timestamp,
    })
  })
}

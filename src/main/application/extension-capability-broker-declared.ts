import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import * as Effect from 'effect/Effect'
import type { DiscoveredExtensionPackage } from '../extensions/types'
import { auditedFailure } from './extension-capability-broker-audit'
import { routeMemoryCapability } from './extension-capability-broker-memory'
import {
  contributionEntryDeclaresCapability,
  contributionEntryDeclaresMethod,
} from './extension-capability-broker-model'
import { routeAuthorizedInvocation } from './extension-capability-broker-results'
import {
  findManifestCapabilityDeclaration,
  getDeclaredScopes,
  methodIsDeclared,
} from './extension-contribution-authorization-model'

const { CAPABILITY, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

/**
 * The last gate of `invokeExtensionCapability`, once the extension, its contribution and the
 * project scope are known: the manifest must declare the capability, method and scope, and the
 * calling contribution must be bound to them. Then the call is routed to its capability.
 */
export function routeDeclaredInvocation(input: {
  readonly invocation: ExtensionInvokeInput
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly entry: ExtensionContributionRegistryEntry | null
  readonly timestamp: number
}) {
  const { invocation, extensionPackage, entry, timestamp } = input
  return Effect.gen(function* () {
    // `openwaggle.memory` needs no `capabilities` entry and no binding on the calling contribution:
    // the manifest's `contributions.memoryProviders` authorizes it (checked by the route), so a
    // settings section bound to `openwaggle.sqlite` can still call `notifyChanged`.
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

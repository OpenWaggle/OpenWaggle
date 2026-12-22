import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { safeDecodeUnknown } from '@shared/schema'
import { extensionMemoryNotifyChangedPayloadSchema } from '@shared/schemas/extension-broker-host-capabilities'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { DiscoveredExtensionPackage } from '../extensions/types'
import { ExtensionMemoryProviderRegistry } from '../ports/extension-memory-provider-registry'
import { auditedFailure, auditedSuccess } from './extension-capability-broker-audit'
import { unsupportedMethod } from './extension-capability-broker-openwaggle-common'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

interface MemoryRouteInput {
  readonly invocation: ExtensionInvokeInput
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly timestamp: number
}

function declaresMemoryProviders(extensionPackage: DiscoveredExtensionPackage) {
  const providers = extensionPackage.manifest?.contributions?.memoryProviders
  return providers !== undefined && providers.length > 0
}

function routeNotifyChanged(input: MemoryRouteInput) {
  if (!declaresMemoryProviders(input.extensionPackage)) {
    return auditedFailure({
      invocation: input.invocation,
      code: FAILURE_CODE.UNDECLARED_CAPABILITY,
      message: `Extension "${input.extensionPackage.id}" declares no contributions.memoryProviders, so it cannot call sdk.memory.notifyChanged.`,
      timestamp: input.timestamp,
    })
  }
  const decoded = safeDecodeUnknown(
    extensionMemoryNotifyChangedPayloadSchema,
    input.invocation.payload,
  )
  if (!decoded.success) {
    return auditedFailure({
      invocation: input.invocation,
      code: FAILURE_CODE.INVALID_PAYLOAD,
      message: 'Invalid extension Memory payload.',
      issues: decoded.issues,
      timestamp: input.timestamp,
    })
  }
  return Effect.gen(function* () {
    const registry = yield* Effect.serviceOption(ExtensionMemoryProviderRegistry)
    if (Option.isNone(registry)) {
      return yield* auditedFailure({
        invocation: input.invocation,
        code: FAILURE_CODE.UNSUPPORTED_CAPABILITY,
        message: 'Memory providers are not available in this runtime.',
        timestamp: input.timestamp,
      })
    }
    // The extension is the one the broker authorized, never one the payload names, so an
    // extension reaches only its own providers.
    registry.value.notifyChanged(input.extensionPackage.id, decoded.data.providerId)
    return yield* auditedSuccess({
      invocation: input.invocation,
      timestamp: input.timestamp,
      value: {
        extensionId: input.invocation.extensionId,
        contributionId: input.invocation.contributionId,
        capability: CAPABILITY.MEMORY,
        method: METHOD.NOTIFY_CHANGED,
        notified: true,
      },
    })
  })
}

/**
 * `openwaggle.memory`, for a frame that has no `trusted.main` module to call `notifyChanged`
 * through. It needs no `capabilities` entry: declaring `contributions.memoryProviders` is the
 * authorization, and `routeNotifyChanged` checks it.
 */
export function routeMemoryCapability(input: MemoryRouteInput) {
  return input.invocation.method === METHOD.NOTIFY_CHANGED
    ? routeNotifyChanged(input)
    : unsupportedMethod(input)
}

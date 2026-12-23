import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { safeDecodeUnknown } from '@shared/schema'
import {
  extensionEmbeddingsEmbedPayloadSchema,
  extensionMemoryNotifyChangedPayloadSchema,
} from '@shared/schemas/extension-broker'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { DiscoveredExtensionPackage } from '../extensions/types'
import {
  ExtensionEmbeddingsHost,
  type ExtensionEmbeddingsHostShape,
  ExtensionMemoryProviderRegistry,
} from '../ports/extension-host-capabilities'
import { auditedFailure, auditedSuccess } from './extension-capability-broker-audit'
import { unsupportedMethod } from './extension-capability-broker-openwaggle-common'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

/** Texts one `embed` call may carry; a longer list is split by the caller (documented in the SDK docs). */
export const EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL = 64
/** Characters one text may have; the model reads about 512 tokens, so more costs and adds nothing. */
export const EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH = 8192

interface MemoryRouteInput {
  readonly invocation: ExtensionInvokeInput
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly timestamp: number
}

interface EmbeddingsRouteInput {
  readonly invocation: ExtensionInvokeInput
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

export function routeMemoryCapability(input: MemoryRouteInput) {
  return input.invocation.method === METHOD.NOTIFY_CHANGED
    ? routeNotifyChanged(input)
    : unsupportedMethod(input)
}

function invalidEmbeddingsPayload(
  input: EmbeddingsRouteInput,
  message: string,
  issues?: readonly string[],
) {
  return auditedFailure({
    invocation: input.invocation,
    code: FAILURE_CODE.INVALID_PAYLOAD,
    message,
    ...(issues !== undefined ? { issues } : {}),
    timestamp: input.timestamp,
  })
}

function withEmbeddingsHost(
  input: EmbeddingsRouteInput,
  use: (host: ExtensionEmbeddingsHostShape) => ReturnType<typeof auditedSuccess>,
) {
  return Effect.gen(function* () {
    const host = yield* Effect.serviceOption(ExtensionEmbeddingsHost)
    if (Option.isNone(host)) {
      return yield* auditedFailure({
        invocation: input.invocation,
        code: FAILURE_CODE.UNSUPPORTED_CAPABILITY,
        message: 'The embeddings capability is not available in this runtime.',
        timestamp: input.timestamp,
      })
    }
    return yield* use(host.value)
  })
}

function embeddingsResultBase(input: EmbeddingsRouteInput) {
  return {
    extensionId: input.invocation.extensionId,
    contributionId: input.invocation.contributionId,
    capability: CAPABILITY.EMBEDDINGS,
  } as const
}

function routeEmbeddingsInfo(input: EmbeddingsRouteInput) {
  const base = embeddingsResultBase(input)
  return withEmbeddingsHost(input, (host) =>
    host.info().pipe(
      Effect.flatMap((info) =>
        auditedSuccess({
          invocation: input.invocation,
          timestamp: input.timestamp,
          value: { ...base, method: METHOD.INFO, ...info },
        }),
      ),
    ),
  )
}

function routeEmbeddingsEmbed(input: EmbeddingsRouteInput) {
  const base = embeddingsResultBase(input)
  const decoded = safeDecodeUnknown(extensionEmbeddingsEmbedPayloadSchema, input.invocation.payload)
  if (!decoded.success) {
    return invalidEmbeddingsPayload(input, 'Invalid extension embeddings payload.', decoded.issues)
  }
  const { texts, purpose } = decoded.data
  if (texts.length > EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL) {
    return invalidEmbeddingsPayload(
      input,
      `Embed at most ${String(EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL)} texts per call; got ${String(texts.length)}.`,
    )
  }
  const oversized = texts.findIndex((text) => text.length > EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH)
  if (oversized >= 0) {
    return invalidEmbeddingsPayload(
      input,
      `Text ${String(oversized)} is longer than ${String(EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH)} characters; split it into passages.`,
    )
  }
  return withEmbeddingsHost(input, (host) =>
    host.embed({ texts, purpose }).pipe(
      Effect.flatMap((result) =>
        auditedSuccess({
          invocation: input.invocation,
          timestamp: input.timestamp,
          value: { ...base, method: METHOD.EMBED, ...result },
        }),
      ),
    ),
  )
}

export function routeEmbeddingsCapability(input: EmbeddingsRouteInput) {
  if (input.invocation.method === METHOD.INFO) return routeEmbeddingsInfo(input)
  if (input.invocation.method === METHOD.EMBED) return routeEmbeddingsEmbed(input)
  return unsupportedMethod(input)
}

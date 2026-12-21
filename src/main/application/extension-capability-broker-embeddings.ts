import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { safeDecodeUnknown } from '@shared/schema'
import { extensionEmbeddingsEmbedPayloadSchema } from '@shared/schemas/extension-broker-host-capabilities'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  ExtensionEmbeddingsHost,
  type ExtensionEmbeddingsHostShape,
} from '../ports/extension-embeddings-host'
import { auditedFailure, auditedSuccess } from './extension-capability-broker-audit'
import { unsupportedMethod } from './extension-capability-broker-openwaggle-common'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

/** Texts one `embed` call may carry; a longer list is split by the caller (documented in the SDK docs). */
export const EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL = 64
/** Characters one text may have; the model reads about 512 tokens, so more costs and adds nothing. */
export const EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH = 8192

interface EmbeddingsRouteInput {
  readonly invocation: ExtensionInvokeInput
  readonly timestamp: number
}

function invalidPayload(input: EmbeddingsRouteInput, message: string, issues?: readonly string[]) {
  return auditedFailure({
    invocation: input.invocation,
    code: FAILURE_CODE.INVALID_PAYLOAD,
    message,
    ...(issues !== undefined ? { issues } : {}),
    timestamp: input.timestamp,
  })
}

function withHost(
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

function resultBase(input: EmbeddingsRouteInput) {
  return {
    extensionId: input.invocation.extensionId,
    contributionId: input.invocation.contributionId,
    capability: CAPABILITY.EMBEDDINGS,
  } as const
}

function routeInfo(input: EmbeddingsRouteInput) {
  const base = resultBase(input)
  return withHost(input, (host) =>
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

function oversizedText(texts: readonly string[]) {
  const index = texts.findIndex((text) => text.length > EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH)
  return index < 0 ? null : index
}

function routeEmbed(input: EmbeddingsRouteInput) {
  const base = resultBase(input)
  const decoded = safeDecodeUnknown(extensionEmbeddingsEmbedPayloadSchema, input.invocation.payload)
  if (!decoded.success) {
    return invalidPayload(input, 'Invalid extension embeddings payload.', decoded.issues)
  }
  const { texts, purpose } = decoded.data
  if (texts.length > EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL) {
    return invalidPayload(
      input,
      `Embed at most ${String(EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL)} texts per call; got ${String(texts.length)}.`,
    )
  }
  const oversized = oversizedText(texts)
  if (oversized !== null) {
    return invalidPayload(
      input,
      `Text ${String(oversized)} is longer than ${String(EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH)} characters; split it into passages.`,
    )
  }
  return withHost(input, (host) =>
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
  if (input.invocation.method === METHOD.INFO) return routeInfo(input)
  if (input.invocation.method === METHOD.EMBED) return routeEmbed(input)
  return unsupportedMethod(input)
}

import type * as Schema from 'effect/Schema'
import { ExtensionCapabilityError } from '../capability-error.js'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import type {
  ExtensionEmbeddingsEmbedResult,
  ExtensionEmbeddingsInfo,
  ExtensionEmbeddingsSdk,
} from '../embeddings.js'
import type { ExtensionSdkInvoke } from '../sdk-types.js'
import {
  extensionEmbeddingsEmbedPayloadSchema,
  extensionEmbeddingsEmbedResultSchema,
  extensionEmbeddingsInfoResultSchema,
} from './broker-schemas-embeddings.js'
import { toDecodedOperationResult } from './broker-validation.js'
import { formatValidationIssue, validateWithSchema } from './schema.js'

const APP_SCOPE = { kind: 'app' } as const
const EMBEDDINGS_CAPABILITY = OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.EMBEDDINGS
const EMBEDDINGS_PAYLOAD_ERROR = 'Invalid embeddings capability request payload.'
const EMBEDDINGS_RESULT_ERROR = 'Extension broker returned an invalid embeddings capability result.'

async function invokeEmbeddings<TValue, TEncoded>(input: {
  readonly invoke: ExtensionSdkInvoke
  readonly method: string
  readonly payload: unknown
  readonly schema: Schema.Codec<TValue, TEncoded>
}) {
  const raw = await input.invoke({
    capability: EMBEDDINGS_CAPABILITY,
    method: input.method,
    scope: APP_SCOPE,
    payload: input.payload,
  })
  const decoded = toDecodedOperationResult(raw, input.schema, EMBEDDINGS_RESULT_ERROR)
  if (!decoded.ok) {
    throw new ExtensionCapabilityError({
      code: decoded.error.code,
      capability: EMBEDDINGS_CAPABILITY,
      method: input.method,
      message: decoded.error.message,
      ...(decoded.error.issues !== undefined ? { issues: decoded.error.issues } : {}),
    })
  }
  return decoded.value
}

export function createExtensionEmbeddingsSdk(invoke: ExtensionSdkInvoke) {
  const sdk: ExtensionEmbeddingsSdk = {
    info: async () => {
      const value = await invokeEmbeddings({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.INFO,
        payload: {},
        schema: extensionEmbeddingsInfoResultSchema,
      })
      if (value.available) {
        return {
          available: true,
          modelId: value.modelId,
          dimensions: value.dimensions,
        } satisfies ExtensionEmbeddingsInfo
      }
      return {
        available: false,
        state: value.state,
        ...(value.message !== undefined ? { message: value.message } : {}),
      } satisfies ExtensionEmbeddingsInfo
    },
    embed: async (request) => {
      const checkedPayload = validateWithSchema(extensionEmbeddingsEmbedPayloadSchema, request)
      if (!checkedPayload.success) {
        throw new ExtensionCapabilityError({
          code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
          capability: EMBEDDINGS_CAPABILITY,
          method: OPENWAGGLE_EXTENSION_BROKER.METHOD.EMBED,
          message: EMBEDDINGS_PAYLOAD_ERROR,
          issues: checkedPayload.issues.map(formatValidationIssue),
        })
      }
      const value = await invokeEmbeddings({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.EMBED,
        payload: checkedPayload.value,
        schema: extensionEmbeddingsEmbedResultSchema,
      })
      if (value.available) {
        return {
          available: true,
          modelId: value.modelId,
          dimensions: value.dimensions,
          vectors: value.vectors,
        } satisfies ExtensionEmbeddingsEmbedResult
      }
      return {
        available: false,
        state: value.state,
        ...(value.message !== undefined ? { message: value.message } : {}),
      } satisfies ExtensionEmbeddingsEmbedResult
    },
  }
  return sdk
}

import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import { nonEmptyStringSchema } from './broker-schemas-core.js'
import { extensionContributionIdSchema, extensionIdSchema } from './manifest-primitives.js'
import * as SchemaCheck from './schema-checks.js'

const positiveIntSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)

export const extensionEmbeddingsPurposeSchema = Schema.Literals(['query', 'passage'])

export const extensionEmbeddingsUnavailableStateSchema = Schema.Literals([
  'missing',
  'downloading',
  'offline',
  'failed',
])

export const extensionEmbeddingsEmbedPayloadSchema = Schema.Struct({
  texts: Schema.Array(Schema.String),
  purpose: extensionEmbeddingsPurposeSchema,
})

const embeddingsResultBase = {
  extensionId: extensionIdSchema,
  contributionId: extensionContributionIdSchema,
  capability: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.EMBEDDINGS),
}

export const extensionEmbeddingsInfoAvailableResultSchema = Schema.Struct({
  ...embeddingsResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.INFO),
  available: Schema.Literal(true),
  modelId: nonEmptyStringSchema,
  dimensions: positiveIntSchema,
})

export const extensionEmbeddingsInfoUnavailableResultSchema = Schema.Struct({
  ...embeddingsResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.INFO),
  available: Schema.Literal(false),
  state: extensionEmbeddingsUnavailableStateSchema,
  message: Schema.optionalKey(nonEmptyStringSchema),
})

export const extensionEmbeddingsInfoResultSchema = Schema.Union([
  extensionEmbeddingsInfoAvailableResultSchema,
  extensionEmbeddingsInfoUnavailableResultSchema,
])

export const extensionEmbeddingsEmbedAvailableResultSchema = Schema.Struct({
  ...embeddingsResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.EMBED),
  available: Schema.Literal(true),
  modelId: nonEmptyStringSchema,
  dimensions: positiveIntSchema,
  vectors: Schema.Array(Schema.Array(Schema.Number.pipe(Schema.check(SchemaCheck.finite())))),
})

export const extensionEmbeddingsEmbedUnavailableResultSchema = Schema.Struct({
  ...embeddingsResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.EMBED),
  available: Schema.Literal(false),
  state: extensionEmbeddingsUnavailableStateSchema,
  message: Schema.optionalKey(nonEmptyStringSchema),
})

export const extensionEmbeddingsEmbedResultSchema = Schema.Union([
  extensionEmbeddingsEmbedAvailableResultSchema,
  extensionEmbeddingsEmbedUnavailableResultSchema,
])

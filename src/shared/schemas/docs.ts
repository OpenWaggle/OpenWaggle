import { firstPartyDocTopicSchema } from '@openwaggle/extension-sdk/internal/docs-schemas'
import { Schema, SchemaCheck } from '@shared/schema'

// The docs views extensions read through the broker are the public SDK contract.
export { firstPartyDocTopicSchema } from '@openwaggle/extension-sdk/internal/docs-schemas'

const nonEmptyStringSchema = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))

export const docsListInputSchema = Schema.Struct({
  projectPaths: Schema.optionalKey(Schema.mutable(Schema.Array(nonEmptyStringSchema))),
  includeExtensions: Schema.optionalKey(Schema.Boolean),
})

export const docsResolveTopicInputSchema = Schema.Struct({
  topic: firstPartyDocTopicSchema,
})

export const installedDocsGroupSchema = Schema.Struct({
  id: Schema.Literals(['openwaggle', 'pi']),
  title: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
})

export const installedDocsTopicSchema = Schema.Struct({
  topic: firstPartyDocTopicSchema,
  source: Schema.Literals(['openwaggle', 'pi']),
  group: nonEmptyStringSchema,
  title: nonEmptyStringSchema,
  description: Schema.optionalKey(nonEmptyStringSchema),
  section: Schema.optionalKey(nonEmptyStringSchema),
  order: Schema.Number,
  sourcePath: nonEmptyStringSchema,
  bundlePath: nonEmptyStringSchema,
  aliases: Schema.mutable(Schema.Array(nonEmptyStringSchema)),
  keywords: Schema.mutable(Schema.Array(nonEmptyStringSchema)),
  contentHash: nonEmptyStringSchema,
})

export const installedDocsManifestSchema = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  generatedAt: nonEmptyStringSchema,
  readmePath: nonEmptyStringSchema,
  groups: Schema.mutable(Schema.Array(installedDocsGroupSchema)),
  topics: Schema.mutable(Schema.Array(installedDocsTopicSchema)),
})

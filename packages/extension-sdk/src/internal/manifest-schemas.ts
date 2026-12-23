import * as SchemaCheck from './schema-checks.js'
import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION } from '../constants.js'
import {
  extensionCapabilityDeclarationSchema,
  extensionContributionsSchema,
} from './manifest-contributions.js'
import {
  extensionContributionIdSchema,
  extensionIdSchema,
  extensionNonEmptyStringSchema,
  extensionRelativePathSchema,
  extensionSemverVersionSchema,
  isBuildCommand,
  isNetworkOrigin,
  isOpenUrlSchemeName,
  isRuntimeRequirementBinary,
} from './manifest-primitives.js'
import { MANIFEST_JSON_SCHEMA } from './manifest-json-schema.js'
import { OPEN_URL_SCHEME } from './open-url-scheme.js'

export const extensionRuntimeRequirementTypeSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_TYPES,
)
export const extensionRuntimeRequirementSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  label: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  kind: Schema.optionalKey(extensionRuntimeRequirementTypeSchema),
  command: Schema.optionalKey(extensionRelativePathSchema),
  binary: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(
        Schema.makeFilter(isRuntimeRequirementBinary, {
          toJsonSchema: () => MANIFEST_JSON_SCHEMA.RUNTIME_REQUIREMENT_BINARY,
        }),
      ),
    ),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter((requirement) => {
      const hasBinary = requirement.binary !== undefined
      const hasCommand = requirement.command !== undefined
      if (hasBinary === hasCommand) {
        return 'Declare exactly one runtime requirement target: binary or command.'
      }
      if (
        hasBinary &&
        requirement.kind !== undefined &&
        requirement.kind !== OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_TYPE.BINARY
      ) {
        return 'Runtime requirement kind must be "binary" when binary is declared.'
      }
      if (
        hasCommand &&
        requirement.kind !== undefined &&
        requirement.kind !== OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_TYPE.COMMAND
      ) {
        return 'Runtime requirement kind must be "command" when command is declared.'
      }
      return true
    }),
  ),
)

export const extensionInstallSourceSchema = Schema.Literals(OPENWAGGLE_EXTENSION.INSTALL_SOURCES)
export const extensionInstallSchema = Schema.Struct({ source: extensionInstallSourceSchema })
export const extensionBuildSchema = Schema.Struct({
  command: extensionNonEmptyStringSchema.pipe(
    Schema.check(
      Schema.makeFilter(isBuildCommand, { toJsonSchema: () => MANIFEST_JSON_SCHEMA.BUILD_COMMAND }),
    ),
  ),
  outputs: Schema.optionalKey(Schema.Array(extensionRelativePathSchema)),
})
export const extensionNetworkSchema = Schema.Struct({
  origins: Schema.Array(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(
        Schema.makeFilter(isNetworkOrigin, {
          toJsonSchema: () => MANIFEST_JSON_SCHEMA.NETWORK_ORIGIN,
        }),
      ),
    ),
  ),
})
/**
 * The schemes besides https the extension's Memory notes may link to, each opened in another app
 * once the person allows it (`obsidian` for `obsidian://open?vault=…`). Only the names are checked
 * here: a scheme that is not on OpenWaggle's allow list, or is refused, is dropped with a warning
 * (`partitionOpenUrlSchemes`), so a change to the list never makes a manifest invalid.
 */
export const extensionOpenUrlSchemesSchema = Schema.Array(
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter(isOpenUrlSchemeName, {
        toJsonSchema: () => MANIFEST_JSON_SCHEMA.OPEN_URL_SCHEME,
      }),
    ),
  ),
).pipe(
  Schema.check(
    Schema.makeFilter(
      (schemes) =>
        new Set(schemes).size === schemes.length || 'Must not list the same scheme more than once.',
      { toJsonSchema: () => ({ uniqueItems: true }) },
    ),
  ),
  Schema.check(SchemaCheck.maxItems(OPEN_URL_SCHEME.MAX_ITEMS)),
)
export const extensionDocsTopicDeclarationSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  title: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  path: extensionRelativePathSchema,
  description: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.DESCRIPTION_MAX_LENGTH)),
    ),
  ),
  aliases: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
  keywords: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
})
export const extensionDocsSchema = Schema.Struct({
  topics: Schema.optionalKey(Schema.Array(extensionDocsTopicDeclarationSchema)),
})

interface TrustedRendererBoundaryInput {
  readonly trusted?: { readonly renderer?: string }
  readonly contributions?: Readonly<
    Partial<
      Record<
        (typeof OPENWAGGLE_EXTENSION.ENTRY_CONTRIBUTION_FAMILIES)[number],
        readonly { readonly runtime?: string }[] | undefined
      >
    >
  >
}

function validateTrustedRendererRuntimeBoundary(manifest: TrustedRendererBoundaryInput) {
  const usesTrustedRenderer = OPENWAGGLE_EXTENSION.ENTRY_CONTRIBUTION_FAMILIES.some((family) =>
    manifest.contributions?.[family]?.some(
      (contribution) =>
        contribution.runtime === OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.TRUSTED_RENDERER,
    ),
  )
  return (
    !usesTrustedRenderer ||
    manifest.trusted?.renderer !== undefined ||
    'Trusted renderer contributions require trusted.renderer to declare privileged renderer runtime execution.'
  )
}

export const openWaggleExtensionManifestSchema = Schema.Struct({
  manifestVersion: Schema.Literal(1),
  id: extensionIdSchema,
  name: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  version: extensionSemverVersionSchema,
  description: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.DESCRIPTION_MAX_LENGTH)),
    ),
  ),
  /**
   * The Browse category: memory, workflow, usage, providers, devops, preview-and-files,
   * agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096).
   */
  category: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
    ),
  ),
  sdk: Schema.Struct({ openwaggle: extensionNonEmptyStringSchema }),
  sourceFiles: Schema.Array(extensionRelativePathSchema),
  builtArtifacts: Schema.Array(extensionRelativePathSchema),
  install: Schema.optionalKey(extensionInstallSchema),
  build: Schema.optionalKey(extensionBuildSchema),
  docs: Schema.optionalKey(extensionDocsSchema),
  network: Schema.optionalKey(extensionNetworkSchema),
  openUrlSchemes: Schema.optionalKey(extensionOpenUrlSchemesSchema),
  capabilities: Schema.optionalKey(Schema.Array(extensionCapabilityDeclarationSchema)),
  contributions: Schema.optionalKey(extensionContributionsSchema),
  pi: Schema.optionalKey(
    Schema.Struct({
      resourceRoots: Schema.optionalKey(Schema.Array(extensionRelativePathSchema)),
    }),
  ),
  trusted: Schema.optionalKey(
    Schema.Struct({
      main: Schema.optionalKey(extensionRelativePathSchema),
      renderer: Schema.optionalKey(extensionRelativePathSchema),
    }),
  ),
  runtimeRequirements: Schema.optionalKey(Schema.Array(extensionRuntimeRequirementSchema)),
}).pipe(Schema.check(Schema.makeFilter(validateTrustedRendererRuntimeBoundary)))

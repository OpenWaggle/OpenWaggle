import { withExcessPropertiesRefused } from './schema-fields.js'
import * as SchemaCheck from './schema-checks.js'
import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION } from '../constants.js'
import {
  extensionCapabilityScopeSchema,
  extensionCommandContributionFamilySchema,
  extensionContributionEntryPathSchema,
  extensionContributionFamilySchema,
  extensionContributionIdSchema,
  extensionContributionRuntimeSchema,
  extensionExecutionPlacementSchema,
  extensionLucideIconNameSchema,
  extensionNonEmptyStringSchema,
  extensionSvgIconPathSchema,
  brokerCapabilityMethodsRule,
} from './manifest-primitives.js'

export const extensionCapabilityDeclarationSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  methods: Schema.optionalKey(Schema.Array(extensionContributionIdSchema)),
  scopes: Schema.optionalKey(Schema.Array(extensionCapabilityScopeSchema)),
}).pipe(Schema.check(Schema.makeFilter(brokerCapabilityMethodsRule)))

const brokerBindingSchema = {
  capability: Schema.optionalKey(extensionContributionIdSchema),
  method: Schema.optionalKey(extensionContributionIdSchema),
  methods: Schema.optionalKey(Schema.Array(extensionContributionIdSchema)),
}
export const extensionContributionTargetSchema = Schema.Struct({
  projectPaths: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
  sessionIds: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
})
export const extensionContributionMatchSchema = Schema.Struct({
  toolNames: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
  customMessageNames: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
  interactionKinds: Schema.optionalKey(Schema.Array(extensionNonEmptyStringSchema)),
})

function validateEntryRuntime(input: {
  readonly runtime: (typeof OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIMES)[number]
  readonly execution: (typeof OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENTS)[number]
}) {
  return (
    input.runtime !== OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.TRUSTED_RENDERER ||
    input.execution === OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.HOST_RENDERER ||
    'Trusted renderer contributions must execute in the host renderer.'
  )
}

export const extensionCommandContributionSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  title: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  category: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
    ),
  ),
  target: Schema.optionalKey(extensionContributionTargetSchema),
  ...brokerBindingSchema,
})

const entryContributionFields = {
  id: extensionContributionIdSchema,
  title: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  runtime: extensionContributionRuntimeSchema,
  execution: extensionExecutionPlacementSchema,
  entry: extensionContributionEntryPathSchema,
  target: Schema.optionalKey(extensionContributionTargetSchema),
  matches: Schema.optionalKey(extensionContributionMatchSchema),
  ...brokerBindingSchema,
}

export const extensionRouteContributionSchema = Schema.Struct(entryContributionFields).pipe(
  Schema.check(Schema.makeFilter(validateEntryRuntime)),
)

export const extensionSlotContributionSchema = extensionRouteContributionSchema

/**
 * A side panel's Panel rail icon: a bundled Lucide icon name in kebab-case, or a package-relative
 * single-colour `.svg` file. OpenWaggle uses only the icon's shape and paints it in its own colours.
 */
export const extensionSidePanelIconSchema = Schema.Union([
  extensionLucideIconNameSchema,
  withExcessPropertiesRefused(Schema.Struct({ svg: extensionSvgIconPathSchema })),
])

export const extensionSidePanelContributionSchema = Schema.Struct({
  ...entryContributionFields,
  icon: Schema.optionalKey(extensionSidePanelIconSchema),
}).pipe(Schema.check(Schema.makeFilter(validateEntryRuntime)))

export const extensionSessionSummaryActionSchema = Schema.Struct({
  family: Schema.Literals(['commands', 'sidePanels', 'dialogs']),
  contributionId: extensionContributionIdSchema,
})

export const extensionSessionSummaryRowSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  label: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  value: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.DESCRIPTION_MAX_LENGTH)),
    ),
  ),
  badge: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
    ),
  ),
  count: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.nonNegative())),
  ),
  resourceId: Schema.optionalKey(extensionContributionIdSchema),
  action: Schema.optionalKey(extensionSessionSummaryActionSchema),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (row) =>
        row.resourceId === undefined ||
        row.action === undefined ||
        'Session Summary rows cannot declare both resourceId and action.',
    ),
  ),
)

const SESSION_SUMMARY_AUTO_COLLAPSE_MIN_MS = 1_000
const SESSION_SUMMARY_AUTO_COLLAPSE_MAX_MS = 300_000

export const extensionSessionSummaryDisclosureSchema = Schema.Struct({
  defaultExpanded: Schema.optionalKey(Schema.Boolean),
  collapsible: Schema.optionalKey(Schema.Boolean),
  autoCollapseAfterMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(SESSION_SUMMARY_AUTO_COLLAPSE_MIN_MS)),
      Schema.check(SchemaCheck.lessThanOrEqualTo(SESSION_SUMMARY_AUTO_COLLAPSE_MAX_MS)),
    ),
  ),
})

const extensionSessionSummaryStateMessageSchema = extensionNonEmptyStringSchema.pipe(
  Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.DESCRIPTION_MAX_LENGTH)),
)

export const extensionSessionSummaryStateSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal('ready') }),
  Schema.Struct({
    status: Schema.Literals(['loading', 'live']),
    message: Schema.optionalKey(extensionSessionSummaryStateMessageSchema),
  }),
  Schema.Struct({
    status: Schema.Literal('failure'),
    message: extensionSessionSummaryStateMessageSchema,
  }),
])

export const extensionSessionSummaryContributionSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  title: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  placement: Schema.optionalKey(Schema.Literals(['context', 'coordination', 'details'])),
  target: Schema.optionalKey(extensionContributionTargetSchema),
  disclosure: Schema.optionalKey(extensionSessionSummaryDisclosureSchema),
  state: Schema.optionalKey(extensionSessionSummaryStateSchema),
  rows: Schema.Array(extensionSessionSummaryRowSchema),
})

export const extensionMemoryProviderStorageKindSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.MEMORY_PROVIDER.STORAGE_KINDS,
)

export const extensionMemoryProviderScopeKindSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.MEMORY_PROVIDER.SCOPES,
)

export const extensionMemoryProviderContributionSchema = Schema.Struct({
  id: extensionContributionIdSchema,
  name: extensionNonEmptyStringSchema.pipe(
    Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH)),
  ),
  description: Schema.optionalKey(
    extensionNonEmptyStringSchema.pipe(
      Schema.check(SchemaCheck.maxLength(OPENWAGGLE_EXTENSION.LIMITS.DESCRIPTION_MAX_LENGTH)),
    ),
  ),
  storageKind: extensionMemoryProviderStorageKindSchema,
  scopes: Schema.Array(extensionMemoryProviderScopeKindSchema).pipe(
    Schema.check(SchemaCheck.minItems(1)),
    Schema.check(
      Schema.makeFilter(
        (scopes) =>
          new Set(scopes).size === scopes.length || 'Must not list the same scope more than once.',
        { toJsonSchema: () => ({ uniqueItems: true }) },
      ),
    ),
  ),
  readOnly: Schema.optionalKey(Schema.Boolean),
  settingsSectionId: Schema.optionalKey(extensionContributionIdSchema),
})

export const extensionContributionsSchema = Schema.Struct({
  commands: Schema.optionalKey(Schema.Array(extensionCommandContributionSchema)),
  slashCommands: Schema.optionalKey(Schema.Array(extensionCommandContributionSchema)),
  routes: Schema.optionalKey(Schema.Array(extensionRouteContributionSchema)),
  settingsSections: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  sidePanels: Schema.optionalKey(Schema.Array(extensionSidePanelContributionSchema)),
  dialogs: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  transcriptRenderers: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  toolRenderers: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  customMessageRenderers: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  interactionRenderers: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  statusWidgets: Schema.optionalKey(Schema.Array(extensionSlotContributionSchema)),
  sessionSummarySections: Schema.optionalKey(
    Schema.Array(extensionSessionSummaryContributionSchema),
  ),
  memoryProviders: Schema.optionalKey(Schema.Array(extensionMemoryProviderContributionSchema)),
})

export const extensionCommandContributionRegistrationSchema = Schema.Struct({
  family: extensionCommandContributionFamilySchema,
  contribution: extensionCommandContributionSchema,
})
export const extensionRouteContributionRegistrationSchema = Schema.Struct({
  family: Schema.Literal(OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.ROUTES),
  contribution: extensionRouteContributionSchema,
})
export const extensionSidePanelContributionRegistrationSchema = Schema.Struct({
  family: Schema.Literal(OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SIDE_PANELS),
  contribution: extensionSidePanelContributionSchema,
})
const { CONTRIBUTION_FAMILY } = OPENWAGGLE_EXTENSION

/**
 * Side panels register only through the side panel schema, so a side panel whose `icon` is invalid
 * is rejected instead of matching the slot schema with its icon silently stripped. Every other
 * slot contribution family registers here.
 */
export const extensionSlotContributionRegistrationSchema = Schema.Struct({
  family: Schema.Literals([
    CONTRIBUTION_FAMILY.SETTINGS_SECTIONS,
    CONTRIBUTION_FAMILY.DIALOGS,
    CONTRIBUTION_FAMILY.TRANSCRIPT_RENDERERS,
    CONTRIBUTION_FAMILY.TOOL_RENDERERS,
    CONTRIBUTION_FAMILY.CUSTOM_MESSAGE_RENDERERS,
    CONTRIBUTION_FAMILY.INTERACTION_RENDERERS,
    CONTRIBUTION_FAMILY.STATUS_WIDGETS,
  ]),
  contribution: extensionSlotContributionSchema,
})
export const extensionSessionSummaryContributionRegistrationSchema = Schema.Struct({
  family: Schema.Literal(OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SESSION_SUMMARY_SECTIONS),
  contribution: extensionSessionSummaryContributionSchema,
})
export const extensionContributionRegistrationSchema = Schema.Union([
  extensionCommandContributionRegistrationSchema,
  extensionRouteContributionRegistrationSchema,
  extensionSidePanelContributionRegistrationSchema,
  extensionSlotContributionRegistrationSchema,
  extensionSessionSummaryContributionRegistrationSchema,
])
export const extensionContributionUnregistrationSchema = Schema.Struct({
  family: extensionContributionFamilySchema,
  contributionId: extensionContributionIdSchema,
})

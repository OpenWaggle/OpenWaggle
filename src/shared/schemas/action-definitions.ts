import { Schema, SchemaCheck } from '@shared/schema'
import {
  ACTION_DEFINITION_LIMITS,
  COMMAND_REPAIR_PROPOSAL_TYPE,
} from '@shared/types/action-definitions'
import { PROJECT_ACTION_LIMITS } from '@shared/types/project-actions'
import { normalizeBrowserPreviewAddress } from '@shared/utils/browser-preview-url'
import { projectActionIconSchema, projectActionShortcutRuleSchema } from './project-actions'

const text = (length: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(length)),
    Schema.check(Schema.makeFilter((value) => value.trim().length > 0 && !value.includes('\0'))),
  )
export const actionDefinitionIdSchema = text(ACTION_DEFINITION_LIMITS.ID_LENGTH).pipe(
  Schema.check(SchemaCheck.pattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)),
)

/** Forward-slash, project-relative paths are also valid on Windows. */
export const actionRelativePathSchema = text(ACTION_DEFINITION_LIMITS.PATH_LENGTH).pipe(
  Schema.check(
    Schema.makeFilter(
      (value) =>
        value === '.' ||
        (!value.startsWith('/') &&
          !value.includes('\\') &&
          !value.includes(':') &&
          value.split('/').every((part) => part !== '..' && part !== '.' && part.length > 0)),
    ),
  ),
)
export const projectTaskReferenceSchema = Schema.Struct({
  provider: Schema.Literals(['package-script', 'hatch-script', 'cargo-alias']),
  source: actionRelativePathSchema,
  task: text(ACTION_DEFINITION_LIMITS.NAME_LENGTH),
  directory: actionRelativePathSchema,
  environment: Schema.optionalKey(text(ACTION_DEFINITION_LIMITS.NAME_LENGTH)),
})
export const actionInvocationSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('command'),
    command: text(ACTION_DEFINITION_LIMITS.COMMAND_LENGTH),
    directory: actionRelativePathSchema,
  }),
  Schema.Struct({ type: Schema.Literal('task'), task: projectTaskReferenceSchema }),
])
export const actionDefinitionSchema = Schema.Struct({
  id: actionDefinitionIdSchema,
  name: text(ACTION_DEFINITION_LIMITS.NAME_LENGTH),
  icon: projectActionIconSchema,
  invocation: actionInvocationSchema,
  kind: Schema.Literals(['task', 'service']),
  allowConcurrent: Schema.Boolean,
  autoOpenPreview: Schema.Boolean,
  previewUrl: Schema.optionalKey(
    text(ACTION_DEFINITION_LIMITS.PATH_LENGTH).pipe(
      Schema.check(Schema.makeFilter((value) => normalizeBrowserPreviewAddress(value) !== null)),
    ),
  ),
  shortcutRules: Schema.optionalKey(
    Schema.Array(projectActionShortcutRuleSchema).pipe(
      Schema.check(SchemaCheck.maxItems(PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT)),
    ),
  ),
}).pipe(
  Schema.check(Schema.makeFilter((action) => action.kind !== 'service' || !action.allowConcurrent)),
)

const repairCommand = Schema.Struct({
  command: text(ACTION_DEFINITION_LIMITS.COMMAND_LENGTH),
  directory: actionRelativePathSchema,
})
export const commandRepairProposalSchema = Schema.Struct({
  type: Schema.Literal(COMMAND_REPAIR_PROPOSAL_TYPE),
  actionId: actionDefinitionIdSchema,
  actionName: text(ACTION_DEFINITION_LIMITS.NAME_LENGTH),
  current: Schema.Struct({
    ...repairCommand.fields,
    resolved: Schema.optionalKey(Schema.Boolean),
  }),
  proposed: repairCommand,
  reason: text(ACTION_DEFINITION_LIMITS.REPAIR_REASON_LENGTH),
})

export const preparationProfileSchema = Schema.Struct({
  id: actionDefinitionIdSchema,
  name: text(ACTION_DEFINITION_LIMITS.NAME_LENGTH),
})
export const preparationDefinitionSchema = Schema.Struct({
  id: actionDefinitionIdSchema,
  profileId: actionDefinitionIdSchema,
  phase: Schema.Literals(['setup', 'cleanup']),
  invocation: actionInvocationSchema,
  runInBackground: Schema.optionalKey(Schema.Boolean),
})
const uniqueIds = (entries: readonly { readonly id: string }[]) =>
  new Set(entries.map((entry) => entry.id)).size === entries.length
export const actionManifestSchema = Schema.Struct({
  version: Schema.Literal(1),
  actions: Schema.Array(actionDefinitionSchema).pipe(
    Schema.check(SchemaCheck.maxItems(ACTION_DEFINITION_LIMITS.DEFINITIONS)),
    Schema.check(Schema.makeFilter(uniqueIds)),
    Schema.check(
      Schema.makeFilter(
        (actions) =>
          actions.reduce((count, action) => count + (action.shortcutRules?.length ?? 0), 0) <=
          PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT,
        {
          message: `A project may have at most ${String(PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT)} action shortcut rules.`,
        },
      ),
    ),
  ),
  profiles: Schema.Array(preparationProfileSchema).pipe(
    Schema.check(SchemaCheck.maxItems(ACTION_DEFINITION_LIMITS.PROFILES)),
    Schema.check(Schema.makeFilter(uniqueIds)),
  ),
  preparation: Schema.Array(preparationDefinitionSchema).pipe(
    Schema.check(SchemaCheck.maxItems(ACTION_DEFINITION_LIMITS.DEFINITIONS)),
    Schema.check(Schema.makeFilter(uniqueIds)),
    Schema.check(
      Schema.makeFilter(
        (entries) =>
          new Set(entries.map((entry) => `${entry.profileId}:${entry.phase}`)).size ===
          entries.length,
      ),
    ),
  ),
})
export const preparationReviewSchema = Schema.Struct({
  definitionId: actionDefinitionIdSchema,
  fingerprint: Schema.String,
  invocation: actionInvocationSchema,
  enabled: Schema.Boolean,
  profileId: Schema.optionalKey(actionDefinitionIdSchema),
  profileName: Schema.optionalKey(Schema.String),
})
const storage = Schema.Literals(['local', 'project'])
export const actionCatalogEditSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('discard-publication') }),
  Schema.Struct({
    type: Schema.Literal('move-definition'),
    collection: Schema.Literals(['actions', 'profiles', 'preparation']),
    id: actionDefinitionIdSchema,
    storage,
  }),
  Schema.Struct({
    type: Schema.Literal('save-action'),
    definition: actionDefinitionSchema,
    storage,
  }),
  Schema.Struct({ type: Schema.Literal('delete-action'), id: actionDefinitionIdSchema, storage }),
  Schema.Struct({
    type: Schema.Literal('save-profile'),
    definition: preparationProfileSchema,
    storage,
  }),
  Schema.Struct({ type: Schema.Literal('delete-profile'), id: actionDefinitionIdSchema, storage }),
  Schema.Struct({
    type: Schema.Literal('save-preparation'),
    definition: preparationDefinitionSchema,
    storage,
  }),
  Schema.Struct({
    type: Schema.Literal('delete-preparation'),
    id: actionDefinitionIdSchema,
    storage,
  }),
  Schema.Struct({
    type: Schema.Literal('review-preparation'),
    id: actionDefinitionIdSchema,
    enabled: Schema.Boolean,
  }),
])

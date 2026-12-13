import { Schema, SchemaCheck } from '@shared/schema'
import { PROJECT_ACTION_ICONS, PROJECT_ACTION_LIMITS } from '@shared/types/project-actions'
import { normalizeBrowserPreviewAddress } from '@shared/utils/browser-preview-url'
import { parseProjectActionWhenExpression } from '@shared/utils/project-action-shortcuts'

const looseRecordSchema = Schema.Record(Schema.String, Schema.Unknown)

const trimmedNonEmptyString = (maxLength: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(maxLength)),
    Schema.check(Schema.makeFilter((value) => value.trim().length > 0)),
  )

const projectActionPreviewUrlSchema = trimmedNonEmptyString(
  PROJECT_ACTION_LIMITS.PREVIEW_URL_LENGTH,
).pipe(
  Schema.check(
    Schema.makeFilter(
      (value) =>
        normalizeBrowserPreviewAddress(value) !== null ||
        'Preview URL must be a valid HTTP or HTTPS address without credentials.',
    ),
  ),
)

export const projectActionIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(PROJECT_ACTION_LIMITS.ID_LENGTH)),
  Schema.check(SchemaCheck.pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
)

export const projectActionIconSchema = Schema.Literals(PROJECT_ACTION_ICONS)

export const projectActionShortcutSchema = Schema.Struct({
  key: trimmedNonEmptyString(PROJECT_ACTION_LIMITS.SHORTCUT_KEY_LENGTH),
  mod: Schema.optionalKey(Schema.Boolean),
  ctrl: Schema.optionalKey(Schema.Boolean),
  shift: Schema.optionalKey(Schema.Boolean),
  alt: Schema.optionalKey(Schema.Boolean),
  meta: Schema.optionalKey(Schema.Boolean),
})

const projectActionShortcutWhenSchema = trimmedNonEmptyString(
  PROJECT_ACTION_LIMITS.SHORTCUT_WHEN_LENGTH,
).pipe(
  Schema.check(
    Schema.makeFilter(
      (expression) =>
        parseProjectActionWhenExpression(expression) !== null ||
        'Shortcut condition must use variables with !, &&, ||, and parentheses.',
    ),
  ),
)

export const projectActionShortcutRuleSchema = Schema.Struct({
  shortcut: projectActionShortcutSchema,
  when: Schema.optionalKey(projectActionShortcutWhenSchema),
  order: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
      Schema.check(SchemaCheck.lessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
    ),
  ),
})

const projectActionShortcutRulesSchema = Schema.mutable(
  Schema.Array(projectActionShortcutRuleSchema).pipe(
    Schema.check(SchemaCheck.maxItems(PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT)),
  ),
)

const projectActionEditableFields = {
  name: trimmedNonEmptyString(PROJECT_ACTION_LIMITS.NAME_LENGTH),
  command: trimmedNonEmptyString(PROJECT_ACTION_LIMITS.COMMAND_LENGTH),
  icon: Schema.optionalKey(projectActionIconSchema),
  runOnWorktreeCreate: Schema.optionalKey(Schema.Boolean),
  previewUrl: Schema.optionalKey(Schema.NullOr(projectActionPreviewUrlSchema)),
  autoOpenPreview: Schema.optionalKey(Schema.Boolean),
  shortcutRules: Schema.optionalKey(Schema.NullOr(projectActionShortcutRulesSchema)),
  shortcut: Schema.optionalKey(Schema.NullOr(projectActionShortcutSchema)),
}

export const storedProjectActionSchema = Schema.StructWithRest(
  Schema.Struct({
    id: projectActionIdSchema,
    name: projectActionEditableFields.name,
    command: projectActionEditableFields.command,
    icon: projectActionIconSchema,
    runOnWorktreeCreate: Schema.Boolean,
    previewUrl: Schema.optionalKey(projectActionPreviewUrlSchema),
    autoOpenPreview: Schema.optionalKey(Schema.Boolean),
    shortcutRules: Schema.optionalKey(projectActionShortcutRulesSchema),
    shortcut: Schema.optionalKey(projectActionShortcutSchema),
  }),
  [looseRecordSchema],
)

export const storedProjectActionsSchema = Schema.mutable(
  Schema.Array(storedProjectActionSchema).pipe(
    Schema.check(SchemaCheck.maxItems(PROJECT_ACTION_LIMITS.ACTIONS_PER_PROJECT)),
    Schema.check(
      Schema.makeFilter(
        (actions) => new Set(actions.map((action) => action.id)).size === actions.length,
        { message: 'Project action ids must be unique.' },
      ),
    ),
    Schema.check(
      Schema.makeFilter(
        (actions) => actions.filter((action) => action.runOnWorktreeCreate).length <= 1,
        { message: 'Only one project action may run on worktree creation.' },
      ),
    ),
    Schema.check(
      Schema.makeFilter(
        (actions) =>
          actions.reduce(
            (count, action) =>
              count + (action.shortcutRules?.length ?? (action.shortcut === undefined ? 0 : 1)),
            0,
          ) <= PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT,
        {
          message: `A project may have at most ${String(PROJECT_ACTION_LIMITS.SHORTCUT_RULES_PER_PROJECT)} action shortcut rules.`,
        },
      ),
    ),
  ),
)

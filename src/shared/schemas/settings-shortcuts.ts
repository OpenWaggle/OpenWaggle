import { Schema, SchemaCheck } from '@shared/schema'
import { isExtensionRightPanelSurfaceId } from '@shared/types/right-panel-surface-id'
import {
  EXTENSION_PANEL_SHORTCUT_LIMITS,
  SHORTCUT_COMMANDS,
  SHORTCUT_RULE_LIMITS,
} from '@shared/types/shortcuts'
import { parseProjectActionWhenExpression } from '@shared/utils/project-action-shortcuts'

/** The single source of the shortcut setting types in `@shared/types/shortcut-contract`. */

export const shortcutCommandSchema = Schema.Literals(SHORTCUT_COMMANDS)

export const shortcutBindingSchema = Schema.Struct({
  key: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(SHORTCUT_RULE_LIMITS.KEY_LENGTH)),
    Schema.check(Schema.makeFilter((key) => key.trim().length > 0)),
  ),
  mod: Schema.optionalKey(Schema.Boolean),
  ctrl: Schema.optionalKey(Schema.Boolean),
  shift: Schema.optionalKey(Schema.Boolean),
  alt: Schema.optionalKey(Schema.Boolean),
  meta: Schema.optionalKey(Schema.Boolean),
})

export const shortcutWhenSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(SHORTCUT_RULE_LIMITS.WHEN_LENGTH)),
  Schema.check(Schema.makeFilter((when) => parseProjectActionWhenExpression(when.trim()) !== null)),
)

/** One ordered built-in command rule. Later active rules win globally. */
export const shortcutRuleSchema = Schema.Struct({
  command: shortcutCommandSchema,
  shortcut: shortcutBindingSchema,
  when: Schema.optionalKey(shortcutWhenSchema),
})

export const shortcutRulesSchema = Schema.Array(shortcutRuleSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SHORTCUT_RULE_LIMITS.RULES)),
)

/** One representative binding per command; `null` leaves the command unassigned. */
export const shortcutBindingsSchema = Schema.Record(
  shortcutCommandSchema,
  Schema.NullOr(shortcutBindingSchema),
)

/**
 * User bindings for extension side panels, keyed by the stable extension Right panel surface id
 * (`extensionRightPanelSurfaceId`). An absent key is unassigned; extensions cannot declare
 * defaults, and a binding outlives its extension so a reinstall gets it back (ADR 0043).
 *
 * Keys are checked by the record filter rather than a key refinement: Effect drops keys that fail
 * an index-signature refinement, which would silently discard a saved binding instead of failing.
 */
export const extensionPanelShortcutBindingsSchema = Schema.Record(
  Schema.String,
  shortcutBindingSchema,
).pipe(
  Schema.check(
    Schema.makeFilter((bindings) => Object.keys(bindings).every(isExtensionRightPanelSurfaceId), {
      message: 'Extension panel shortcuts must be keyed by an extension panel surface id.',
    }),
  ),
  Schema.check(
    Schema.makeFilter(
      (bindings) => Object.keys(bindings).length <= EXTENSION_PANEL_SHORTCUT_LIMITS.BINDINGS,
      {
        message: `At most ${String(EXTENSION_PANEL_SHORTCUT_LIMITS.BINDINGS)} extension panel shortcuts are allowed.`,
      },
    ),
  ),
)

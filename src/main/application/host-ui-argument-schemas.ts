/**
 * The schemas the Host decodes a scalar Host UI argument with. A refusal is the argument's
 * own message, which names it (`Project path must be a non-empty string.`), so the caller sees
 * the text these checks always gave.
 */
import { Schema } from '@shared/schema'
import { isSessionInputTextWithinLimit, SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import { SupportedModelId } from '@shared/types/brand'
import { PROVIDER_CATALOG_SCOPES, parseModelRef } from '@shared/types/llm'
import { THINKING_LEVELS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as SchemaIssue from 'effect/SchemaIssue'

/** Replaces every issue the schema reports, its members' and refinements' included. */
function refused<S extends Schema.Top>(schema: S, message: string) {
  return schema.pipe(
    Schema.catchDecoding<S>(() => Effect.fail(new SchemaIssue.InvalidValue({ message }))),
  )
}

/** The schema with one refusal message, which names the argument it decodes. */
export function withArgumentRefusal<A, I>(schema: Schema.Codec<A, I>, message: string) {
  return refused(schema, message)
}

/** A string with more than whitespace; anything else is refused with one message. */
export function hostUiNonBlankStringSchema(label: string) {
  return refused(
    Schema.String.pipe(Schema.check(Schema.makeFilter((value) => value.trim().length > 0))),
    `${label} must be a non-empty string.`,
  )
}

export function hostUiStringSchema(label: string) {
  return refused(Schema.String, `${label} must be a string.`)
}

/** A non-blank Session operation string no longer than a path may be. */
export function sessionOperationStringSchema(label: string) {
  return hostUiNonBlankStringSchema(label).pipe(
    Schema.check(
      Schema.makeFilter((value) => value.length <= SESSION_INPUT_LIMITS.pathLength, {
        message: `${label} exceeds the input limit.`,
      }),
    ),
  )
}

/**
 * Text a Session takes as a message, blank included: the text a lifecycle command carries
 * (`sessionInputTextSchema`), so a message of attachments alone or a long one is taken here too.
 */
export function sessionInputTextArgumentSchema(label: string) {
  return hostUiStringSchema(label).pipe(
    Schema.check(
      Schema.makeFilter(isSessionInputTextWithinLimit, {
        message: `${label} exceeds the input limit.`,
      }),
    ),
  )
}

/** A canonical `provider/model` reference, branded once it decodes. */
export const sessionModelArgumentSchema = sessionOperationStringSchema('Session model').pipe(
  Schema.check(
    Schema.makeFilter((model) => parseModelRef(model) !== null, {
      message: 'Session model must be a canonical provider/model reference.',
    }),
  ),
  Schema.fromBrand('SupportedModelId', SupportedModelId),
)

export const thinkingLevelArgumentSchema = refused(
  Schema.Literals(THINKING_LEVELS),
  `Thinking level must be one of ${THINKING_LEVELS.join(', ')}.`,
)

export const optionalProjectPathArgumentSchema = refused(
  Schema.Union([Schema.Undefined, Schema.Null, Schema.String]),
  'Project path must be a string, null, or omitted.',
)

export const providerCatalogScopeArgumentSchema = refused(
  Schema.Literals(PROVIDER_CATALOG_SCOPES),
  `Provider catalog scope must be one of ${PROVIDER_CATALOG_SCOPES.join(', ')}.`,
)

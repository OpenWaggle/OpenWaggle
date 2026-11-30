import * as Schema from 'effect/Schema'
import type { JsonValue } from '../json.js'

export const jsonPrimitiveSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
])

export const jsonValueSchema: Schema.Codec<JsonValue> = Schema.suspend(() =>
  Schema.Union([
    jsonPrimitiveSchema,
    Schema.mutable(Schema.Array(jsonValueSchema)),
    Schema.Record(Schema.String, Schema.mutableKey(jsonValueSchema)),
  ]),
)

/**
 * `jsonValueSchema` in a form that takes checks: Effect 4 refuses a check on a suspended schema,
 * and a one-member union decodes, prints and publishes as its member.
 */
export const checkableJsonValueSchema = Schema.Union([jsonValueSchema])

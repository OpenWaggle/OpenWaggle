import * as SchemaCheck from './schema-checks.js'
import * as Schema from 'effect/Schema'
import { jsonValueSchema } from './json-schemas.js'

const nonEmptyStringSchema = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))

export const openWaggleToolCallSurfaceInputSchema = Schema.Struct({
  surface: Schema.Literal('tool'),
  toolCall: Schema.Struct({
    id: nonEmptyStringSchema,
    name: nonEmptyStringSchema,
    input: Schema.optionalKey(jsonValueSchema),
  }),
  toolResult: Schema.optionalKey(
    Schema.Struct({
      ok: Schema.Boolean,
      output: Schema.optionalKey(jsonValueSchema),
      error: Schema.optionalKey(Schema.String),
    }),
  ),
})

export const openWaggleCustomMessageSurfaceInputSchema = Schema.Struct({
  surface: Schema.Literal('custom-message'),
  message: Schema.Struct({
    name: nonEmptyStringSchema,
    payload: Schema.optionalKey(jsonValueSchema),
  }),
})

export const openWaggleInteractionSurfaceInputSchema = Schema.Struct({
  surface: Schema.Literal('interaction'),
  interaction: Schema.Struct({
    id: nonEmptyStringSchema,
    customType: nonEmptyStringSchema,
    payload: Schema.optionalKey(jsonValueSchema),
  }),
})

export const openWaggleTranscriptSurfaceInputSchema = Schema.Struct({
  surface: Schema.Literal('transcript'),
  transcript: Schema.Struct({
    sessionId: Schema.optionalKey(nonEmptyStringSchema),
    messageCount: Schema.Number,
    payload: Schema.optionalKey(jsonValueSchema),
  }),
})

export const openWaggleStatusSurfaceInputSchema = Schema.Struct({
  surface: Schema.Literal('status'),
  status: Schema.Struct({
    label: nonEmptyStringSchema,
    payload: Schema.optionalKey(jsonValueSchema),
  }),
})

export const openWaggleAgentLoopSurfaceInputSchema = Schema.Union([
  openWaggleToolCallSurfaceInputSchema,
  openWaggleCustomMessageSurfaceInputSchema,
  openWaggleInteractionSurfaceInputSchema,
  openWaggleTranscriptSurfaceInputSchema,
  openWaggleStatusSurfaceInputSchema,
])

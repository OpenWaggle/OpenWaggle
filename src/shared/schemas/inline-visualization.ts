import { Schema, SchemaCheck } from '@shared/schema'
import { inlineVisualizationStateSchema } from '@shared/schemas/validation'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameUnregisterInput,
  InlineVisualizationOutcomeInput,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'

/** What the Session Host read for a visualization frame (`inline-visualization:read-source`). */
export const inlineVisualizationReadResultSchema: Schema.Codec<InlineVisualizationReadResult> =
  Schema.Union([
    Schema.Struct({
      status: Schema.Literal('loaded'),
      contents: Schema.String,
      sizeBytes: Schema.Number,
    }),
    Schema.Struct({
      status: Schema.Literal('unavailable'),
      reason: Schema.Literals([
        'invalid-path',
        'missing',
        'too-large',
        'read-failed',
        'session-missing',
      ]),
    }),
  ])

export const inlineVisualizationFrameRegisterInputSchema: Schema.Codec<InlineVisualizationFrameRegisterInput> =
  Schema.Struct({
    frameId: Schema.String,
    reducedMotion: Schema.Boolean,
    sessionId: Schema.String,
    sourcePath: Schema.String,
    restoredState: Schema.optionalKey(Schema.NullOr(inlineVisualizationStateSchema)),
  })

export const inlineVisualizationDownloadInputSchema: Schema.Codec<InlineVisualizationDownloadInput> =
  Schema.Struct({
    suggestedName: Schema.String,
    mimeType: Schema.String,
    base64Data: Schema.String,
  })

const MAX_OUTCOME_ERRORS = 32
const MAX_OUTCOME_TEXT_LENGTH = 4096
const MAX_OUTCOME_IDENTIFIER_LENGTH = 256

function boundedText(max: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.maxLength(max)))
}

const outcomeErrorSchema = Schema.Struct({
  kind: Schema.Literals(['script-error', 'unhandled-rejection', 'load-failed', 'request-refused']),
  phase: Schema.Literals(['load', 'interaction']),
  errorType: boundedText(MAX_OUTCOME_IDENTIFIER_LENGTH),
  message: boundedText(MAX_OUTCOME_TEXT_LENGTH),
  line: Schema.optionalKey(Schema.Number),
  column: Schema.optionalKey(Schema.Number),
  url: Schema.optionalKey(boundedText(MAX_OUTCOME_TEXT_LENGTH)),
})

/** What the window reports about a visualization it stopped showing (ADR 0111). */
const inlineVisualizationOutcomeInputSchema: Schema.Codec<InlineVisualizationOutcomeInput> =
  Schema.Struct({
    outcome: Schema.Struct({
      sessionId: boundedText(MAX_OUTCOME_IDENTIFIER_LENGTH),
      sourcePath: boundedText(MAX_OUTCOME_TEXT_LENGTH),
      model: Schema.optionalKey(boundedText(MAX_OUTCOME_IDENTIFIER_LENGTH)),
      ready: Schema.Boolean,
      errors: Schema.Array(outcomeErrorSchema).pipe(
        Schema.check(SchemaCheck.maxItems(MAX_OUTCOME_ERRORS)),
      ),
      endReason: Schema.optionalKey(
        Schema.Literals(['navigated', 'protocol-lost', 'unresponsive']),
      ),
      unavailableReason: Schema.optionalKey(
        Schema.Literals(['invalid-path', 'missing', 'too-large', 'read-failed', 'session-missing']),
      ),
    }),
  })

const inlineVisualizationFrameReleaseInputSchema: Schema.Codec<InlineVisualizationFrameUnregisterInput> =
  Schema.Struct({
    frameId: Schema.String,
    registrationId: Schema.String,
  })

/** The `visualizations:unregister-frame` argument: a registration to release, or an outcome. */
export const inlineVisualizationFrameUnregisterInputSchema: Schema.Codec<
  InlineVisualizationFrameUnregisterInput | InlineVisualizationOutcomeInput
> = Schema.Union([
  inlineVisualizationFrameReleaseInputSchema,
  inlineVisualizationOutcomeInputSchema,
])

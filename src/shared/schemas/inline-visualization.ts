import {
  MAX_INLINE_VISUALIZATION_OUTCOME_ERRORS,
  MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH,
  MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH,
  MAX_INLINE_VISUALIZATION_PATH_LENGTH,
} from '@shared/constants/inline-visualization'
import { safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import { inlineVisualizationStateSchema } from '@shared/schemas/validation'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameUnregisterInput,
  InlineVisualizationOpenInBrowserInput,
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

const inlineVisualizationOpenInBrowserInputSchema: Schema.Codec<InlineVisualizationOpenInBrowserInput> =
  Schema.Struct({
    openInBrowser: Schema.Struct({
      sessionId: Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH)),
      ),
      sourcePath: Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_PATH_LENGTH)),
      ),
      title: Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH)),
      ),
      theme: Schema.Literals(['light', 'dark']),
    }),
  })

/** Decodes `visualizations:save-download`: either a file download or an explicit Open in browser request. */
export function decodeInlineVisualizationSaveOrOpenInput(input: unknown) {
  const isOpen = typeof input === 'object' && input !== null && 'openInBrowser' in input
  return isOpen
    ? safeDecodeUnknown(inlineVisualizationOpenInBrowserInputSchema, input)
    : safeDecodeUnknown(inlineVisualizationDownloadInputSchema, input)
}

function boundedText(max: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.maxLength(max)))
}

const outcomeErrorSchema = Schema.Struct({
  kind: Schema.Literals(['script-error', 'unhandled-rejection', 'load-failed', 'request-refused']),
  phase: Schema.Literals(['load', 'interaction']),
  errorType: boundedText(MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH),
  message: boundedText(MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH),
  line: Schema.optionalKey(Schema.Number),
  column: Schema.optionalKey(Schema.Number),
  url: Schema.optionalKey(boundedText(MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH)),
})

/** What the window reports about a visualization it stopped showing (ADR 0111). */
const inlineVisualizationOutcomeInputSchema: Schema.Codec<InlineVisualizationOutcomeInput> =
  Schema.Struct({
    outcome: Schema.Struct({
      sessionId: boundedText(MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH),
      // As long as a registered path may be, so a source that registered can report.
      sourcePath: boundedText(MAX_INLINE_VISUALIZATION_PATH_LENGTH),
      model: Schema.optionalKey(boundedText(MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH)),
      ready: Schema.Boolean,
      errors: Schema.Array(outcomeErrorSchema).pipe(
        Schema.check(SchemaCheck.maxItems(MAX_INLINE_VISUALIZATION_OUTCOME_ERRORS)),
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

/**
 * Decodes the `visualizations:unregister-frame` argument: a registration to release, or an
 * outcome. The member is chosen by the `outcome` key, so a refusal names the fields of the one
 * the window meant; a union would report the release's `frameId: is missing` first for any
 * outcome that failed.
 */
export function decodeInlineVisualizationUnregisterInput(input: unknown) {
  const isOutcome = typeof input === 'object' && input !== null && 'outcome' in input
  return isOutcome
    ? safeDecodeUnknown(inlineVisualizationOutcomeInputSchema, input)
    : safeDecodeUnknown(inlineVisualizationFrameReleaseInputSchema, input)
}

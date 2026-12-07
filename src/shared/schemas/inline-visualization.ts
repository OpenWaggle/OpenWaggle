import { Schema } from '@shared/schema'
import { inlineVisualizationStateSchema } from '@shared/schemas/validation'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameUnregisterInput,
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

export const inlineVisualizationFrameUnregisterInputSchema: Schema.Codec<InlineVisualizationFrameUnregisterInput> =
  Schema.Struct({
    frameId: Schema.String,
    registrationId: Schema.String,
  })

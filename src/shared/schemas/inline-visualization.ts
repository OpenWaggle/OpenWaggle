import { Schema } from '@shared/schema'
import { inlineVisualizationStateSchema } from '@shared/schemas/validation'
import type {
  InlineVisualizationDownloadInput,
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameUnregisterInput,
} from '@shared/types/inline-visualization'

/** Only the requested owner's working-directory fields may authorize a source read. */
export const inlineVisualizationSourceOwnerResultSchema = Schema.NullOr(
  Schema.Struct({
    id: Schema.String,
    projectPath: Schema.NullOr(Schema.String),
    environmentMode: Schema.optionalKey(Schema.Literals(['local', 'worktree'])),
    worktreePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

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

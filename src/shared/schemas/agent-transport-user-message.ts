import { Schema, SchemaCheck } from '@shared/schema'
import { messageChangeRequestWatchOriginSchema } from './change-request-watch'
import { messageVisualizationCheckOriginSchema } from './visualization-check'
import { messageScheduledTaskOriginSchema } from './message-scheduled-task-origin'
import { messageSenderOriginSchema } from './message-sender-origin'
import { preparedAttachmentSchema } from './validation'
import { waggleInvocationMetadataSchema } from './waggle'

const logOrderSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

/** A user message's display parts: text and attachment metadata, never Pi model input. */
const userDisplayPartSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('text'), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal('attachment'), attachment: preparedAttachmentSchema }),
])

/** `AgentTransportUserMessage`: a user message the Run incorporated, as the transcript shows it. */
export const agentTransportUserMessageSchema = Schema.Struct({
  parts: Schema.Array(userDisplayPartSchema),
  sessionNodeCreatedOrder: logOrderSchema,
  durableTextSha256: Schema.optionalKey(
    Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[a-f0-9]{64}$/))),
  ),
  waggleInvocation: Schema.optionalKey(waggleInvocationMetadataSchema),
  scheduledTask: Schema.optionalKey(messageScheduledTaskOriginSchema),
  changeRequestWatch: Schema.optionalKey(messageChangeRequestWatchOriginSchema),
  visualizationCheck: Schema.optionalKey(messageVisualizationCheckOriginSchema),
  sender: Schema.optionalKey(messageSenderOriginSchema),
  hiveWake: Schema.optionalKey(Schema.Literal(true)),
})

/** `BackgroundRunUserMessage`: an incorporated user message an active Run snapshot retains. */
export const backgroundRunUserMessageSchema = Schema.Struct({
  ...agentTransportUserMessageSchema.fields,
  messageId: Schema.String,
  timestamp: Schema.Number,
  afterAssistantMessageId: Schema.optionalKey(Schema.String),
})

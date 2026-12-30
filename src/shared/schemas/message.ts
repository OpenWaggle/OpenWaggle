/**
 * A transcript message and its parts: the single source of `Message`, `MessagePart` and the tool
 * call types in `@shared/types/agent` and `@shared/types/tools`. Active Run snapshots decode parts
 * with `messagePartSchema`; the persisted Session detail reader decodes its rows into this shape.
 */
import { Schema } from '@shared/schema'
import {
  messageIdSchema,
  sessionIdSchema,
  supportedModelIdSchema,
  toolCallIdSchema,
} from '@shared/types/brand'
import { memoryTranscriptMarkerSchema } from './memory'
import { messageChangeRequestWatchOriginSchema } from './change-request-watch'
import { messageVisualizationCheckOriginSchema } from './visualization-check'
import { messageScheduledTaskOriginSchema } from './message-scheduled-task-origin'
import { messageSenderOriginSchema } from './message-sender-origin'
import { nestedToolCallsSchema } from './nested-tool-calls'
import { jsonValueSchema, preparedAttachmentSchema } from './validation'
import { waggleInvocationMetadataSchema, waggleMetadataSchema } from './waggle'

/** Tool arguments: a JSON object, read only. */
const toolArgsSchema = Schema.Record(Schema.String, jsonValueSchema)

export const toolCallRequestSchema = Schema.Struct({
  id: toolCallIdSchema,
  name: Schema.String,
  args: toolArgsSchema,
  state: Schema.optionalKey(Schema.Literal('input-complete')),
  /** Nested calls seen live while the call ran, kept in the active Run buffer for reconnects. */
  nestedCalls: Schema.optionalKey(nestedToolCallsSchema),
})

export const toolCallResultSchema = Schema.Struct({
  id: toolCallIdSchema,
  name: Schema.String,
  args: toolArgsSchema,
  result: jsonValueSchema,
  isError: Schema.Boolean,
  /** Duration in ms */
  duration: Schema.Number,
  details: Schema.optionalKey(jsonValueSchema),
  nestedCalls: Schema.optionalKey(nestedToolCallsSchema),
})

export const textPartSchema = Schema.Struct({
  type: Schema.Literal('text'),
  text: Schema.String,
  /**
   * The content block it streamed from, kept by the Host stream buffer only (absent from older
   * Hosts and persisted messages): the renderer matches buffered and shown parts by it.
   */
  contentIndex: Schema.optionalKey(Schema.Number),
})

export const reasoningPartSchema = Schema.Struct({
  type: Schema.Literal('reasoning'),
  text: Schema.String,
  /** The content block it streamed from, as `TextPart.contentIndex`. */
  contentIndex: Schema.optionalKey(Schema.Number),
})

export const attachmentPartSchema = Schema.Struct({
  type: Schema.Literal('attachment'),
  attachment: preparedAttachmentSchema,
})

export const toolCallPartSchema = Schema.Struct({
  type: Schema.Literal('tool-call'),
  toolCall: toolCallRequestSchema,
})

export const toolResultPartSchema = Schema.Struct({
  type: Schema.Literal('tool-result'),
  toolResult: toolCallResultSchema,
})

/** Message parts, a union discriminated by `type`. */
export const messagePartSchema = Schema.Union([
  textPartSchema,
  attachmentPartSchema,
  toolCallPartSchema,
  toolResultPartSchema,
  reasoningPartSchema,
])

export const messageRoleSchema = Schema.Literals(['user', 'assistant', 'system'])

export const compactionSummaryMetadataSchema = Schema.Struct({
  summary: Schema.String,
  tokensBefore: Schema.Number,
  reason: Schema.optionalKey(Schema.Literals(['manual', 'threshold', 'overflow'])),
})

export const branchSummaryMetadataSchema = Schema.Struct({ summary: Schema.String })

export const messageMetadataSchema = Schema.Struct({
  /** Authoritative append order in the native Session log, not its visible transcript index. */
  sessionNodeCreatedOrder: Schema.optionalKey(Schema.Number),
  /** Hash of Pi's transformed user text, used to reconcile steering delivery receipts. */
  durableTextSha256: Schema.optionalKey(Schema.String),
  visualizationSessionId: Schema.optionalKey(sessionIdSchema),
  waggle: Schema.optionalKey(waggleMetadataSchema),
  waggleInvocation: Schema.optionalKey(waggleInvocationMetadataSchema),
  branchSummary: Schema.optionalKey(branchSummaryMetadataSchema),
  compactionSummary: Schema.optionalKey(compactionSummaryMetadataSchema),
  /**
   * The model the Session selected when this response was made. Under a virtual model it differs
   * from `Message.model`, the physical model the router sent the request to.
   */
  selectedModel: Schema.optionalKey(supportedModelIdSchema),
  /** The provider error this response ended with (Pi's `errorMessage` of a failed response). */
  error: Schema.optionalKey(Schema.String),
  /** A user message a Scheduled task run delivered, not one a person typed. */
  scheduledTask: Schema.optionalKey(messageScheduledTaskOriginSchema),
  /** A message a Change request watch delivered: the Host wrote it, not a person. */
  changeRequestWatch: Schema.optionalKey(messageChangeRequestWatchOriginSchema),
  /** A message the Host sent after its own Visualization check of a reply failed (ADR 0111). */
  visualizationCheck: Schema.optionalKey(messageVisualizationCheckOriginSchema),
  /** Non-desktop caller that sent a user message (Queen, Worker, Session, CLI, CLI profile, MCP). */
  sender: Schema.optionalKey(messageSenderOriginSchema),
  /**
   * The notice of a Hive wake: the Host started this Run because Worker updates reached an idle
   * parent. Its row holds the Host's notice text, never anything the user wrote.
   */
  hiveWake: Schema.optionalKey(Schema.Literal(true)),
  /**
   * A Memory marker standing in the transcript (#622 decision 20): the notes a Run loaded, notes
   * changed elsewhere, or Memory unavailable. Its row is the marker's, never a reply.
   */
  memory: Schema.optionalKey(memoryTranscriptMarkerSchema),
})

export const messageSchema = Schema.Struct({
  id: messageIdSchema,
  role: messageRoleSchema,
  parts: Schema.Array(messagePartSchema),
  model: Schema.optionalKey(supportedModelIdSchema),
  metadata: Schema.optionalKey(messageMetadataSchema),
  createdAt: Schema.Number,
})

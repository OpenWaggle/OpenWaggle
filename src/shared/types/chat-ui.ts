import type { AttachmentOrigin, MessageScheduledTaskOrigin, MessageSenderOrigin } from './agent'
import type { MessageChangeRequestWatchOrigin } from './change-request-watch'
import type { MessageVisualizationCheckOrigin } from './visualization-check'
import type { SessionId } from './brand'
import type { MemoryTranscriptMarker } from './memory'
import type { NestedToolCalls } from './tools'
import type { WaggleInvocationMetadata } from './waggle'

export type ChatMessageRole = 'system' | 'user' | 'assistant'

export interface ChatAttachmentPreview {
  readonly id?: string
  readonly name: string
  readonly mimeType?: string
  readonly sizeBytes?: number
  readonly origin?: AttachmentOrigin
  readonly extractedText?: string
}

export interface ChatTextPart {
  readonly type: 'text'
  readonly content: string
  readonly attachment?: ChatAttachmentPreview
}

export interface ChatThinkingPart {
  readonly type: 'thinking'
  readonly content: string
  readonly stepId?: string
}

export interface ChatToolCallPart {
  readonly type: 'tool-call'
  readonly id: string
  readonly name: string
  readonly arguments: string
  readonly state: string
  readonly output?: unknown
  readonly partialOutput?: unknown
  /**
   * Calls this tool made through Pi `ctx.executeTool()`, seen live while it ran, in a record with
   * Pi's limits. They have no transcript entry of their own and render under this call's card.
   */
  readonly nestedCalls?: NestedToolCalls
}

export interface ChatToolResultPart {
  readonly type: 'tool-result'
  readonly toolCallId: string
  readonly content: unknown
  readonly state: string
  readonly error?: string
  readonly output?: unknown
  /** Nested calls Pi recorded on the persisted tool result. */
  readonly nestedCalls?: NestedToolCalls
}

interface ChatBinarySource {
  readonly value: string
}

export interface ChatImagePart {
  readonly type: 'image'
  readonly source: ChatBinarySource
  readonly name?: string
  readonly attachmentIndex?: number
}

export interface ChatAudioPart {
  readonly type: 'audio'
  readonly source: ChatBinarySource
}

export interface ChatVideoPart {
  readonly type: 'video'
  readonly source: ChatBinarySource
}

export interface ChatDocumentPart {
  readonly type: 'document'
  readonly source: ChatBinarySource
}

export type UIMessagePart =
  | ChatTextPart
  | ChatThinkingPart
  | ChatToolCallPart
  | ChatToolResultPart
  | ChatImagePart
  | ChatAudioPart
  | ChatVideoPart
  | ChatDocumentPart

export interface ChatCompactionSummaryMetadata {
  readonly summary: string
  readonly tokensBefore: number
  readonly reason?: 'manual' | 'threshold' | 'overflow'
}

export interface ChatBranchSummaryMetadata {
  readonly summary: string
}

export interface UIMessageMetadata {
  /** Persisted Session node identity used by branch-scoped resource provenance. */
  readonly sessionNodeId?: string
  readonly sessionNodeCreatedOrder?: number
  readonly durableTextSha256?: string
  readonly visualizationSessionId?: SessionId
  readonly branchSummary?: ChatBranchSummaryMetadata
  readonly compactionSummary?: ChatCompactionSummaryMetadata
  readonly waggleInvocation?: WaggleInvocationMetadata
  /** The provider error this response ended with. */
  readonly error?: string
  readonly steerDelivery?: 'waiting-for-compaction' | 'sending'
  /**
   * A user row the Run published when it incorporated the message, before its node was persisted:
   * its id is a stream id, not a Session node id.
   */
  readonly liveIncorporated?: true
  /** A user message a Scheduled task run delivered (Host-recorded), shown as "Scheduled · name". */
  readonly scheduledTask?: MessageScheduledTaskOrigin
  /** A message a Change request watch delivered (Host-recorded), shown as "Watch · #12". */
  readonly changeRequestWatch?: MessageChangeRequestWatchOrigin
  /** A message the Host sent after its own Visualization check failed (Host-recorded), shown as a notice. */
  readonly visualizationCheck?: MessageVisualizationCheckOrigin
  /** Non-desktop caller that sent a user message (Queen, Worker, Session, CLI, CLI profile, MCP). */
  readonly sender?: MessageSenderOrigin
  /** The Host's Hive wake notice: a row the Host wrote, shown as "Hive · Worker updates arrived". */
  readonly hiveWake?: true
  /** A Memory marker's row: notes loaded, notes changed elsewhere, or Memory unavailable. */
  readonly memory?: MemoryTranscriptMarker
}

export interface UIMessage {
  readonly id: string
  readonly role: ChatMessageRole
  readonly parts: UIMessagePart[]
  readonly createdAt?: Date
  readonly metadata?: UIMessageMetadata
}

import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent'
import type { JsonValue } from '@shared/types/json'
import type { SupportedModelId } from '@shared/types/llm'
import type { AgentTransportEvent } from '@shared/types/stream'
import type { PiEntryNodeIds } from './pi-entry-node-ids'
import type { PiUserMessageEntrySource } from './user-message-events'

export interface SessionListenerInput {
  readonly model: SupportedModelId
  readonly getContextWindow?: (provider: string, modelId: string) => number | undefined
  /** Whether the Run's selection is a virtual model, whose router picks the answering model. */
  readonly isVirtualSelection?: () => boolean
  readonly onEvent: (event: AgentTransportEvent) => void
  /** The Run's Session log; null where no user message can arrive, such as manual compaction. */
  readonly sessionEntries: PiUserMessageEntrySource | null
  /** Maps Pi entry ids reported to the transport to the Session's node ids (ADR 0051). */
  readonly nodeIds?: PiEntryNodeIds
  /** The provider whose rate limit Pi's pending retry waits for, if it is one (#511). */
  readonly retryRateLimitedBy?: () => string | undefined
  /**
   * Whether a failed response's error pauses the Run for the person (ADR 0091): its `agent_end`
   * then says the Run goes on, as Pi's own retry does.
   */
  readonly pausesOnError?: (errorMessage: string) => boolean
}

export interface SessionListenerState {
  readonly input: SessionListenerInput
  readonly runId: string
  currentMessageId: string | null
  readonly thinkingSteps: Set<string>
  readonly startedToolCalls: Set<string>
  readonly toolCallInputs: Map<string, JsonValue>
  /** Per streaming tool call: the Pi arguments object last emitted and raw deltas held since. */
  readonly toolCallStreams: Map<string, ToolCallStreamState>
}

export interface ToolCallStreamState {
  readonly arguments: unknown
  pendingDelta: string
  /** Raw delta characters already emitted for this call; small inputs stay live on every delta. */
  emittedChars: number
}

export interface PiAssistantToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: unknown
}

export type MessageStartSessionEvent = Extract<AgentSessionEvent, { type: 'message_start' }>
export type MessageUpdateSessionEvent = Extract<AgentSessionEvent, { type: 'message_update' }>
export type MessageEndSessionEvent = Extract<AgentSessionEvent, { type: 'message_end' }>
export type QueueUpdateSessionEvent = Extract<AgentSessionEvent, { type: 'queue_update' }>
export type CompactionStartSessionEvent = Extract<AgentSessionEvent, { type: 'compaction_start' }>
export type CompactionEndSessionEvent = Extract<AgentSessionEvent, { type: 'compaction_end' }>
export type AutoRetryStartSessionEvent = Extract<AgentSessionEvent, { type: 'auto_retry_start' }>
export type AutoRetryEndSessionEvent = Extract<AgentSessionEvent, { type: 'auto_retry_end' }>
export type AgentEndSessionEvent = Extract<AgentSessionEvent, { type: 'agent_end' }>
export type ToolExecutionStartSessionEvent = Extract<
  AgentSessionEvent,
  { type: 'tool_execution_start' }
>
export type ToolExecutionUpdateSessionEvent = Extract<
  AgentSessionEvent,
  { type: 'tool_execution_update' }
>
export type ToolExecutionEndSessionEvent = Extract<
  AgentSessionEvent,
  { type: 'tool_execution_end' }
>

export type AssistantMessageEvent = MessageUpdateSessionEvent['assistantMessageEvent']
export type TextDeltaAssistantEvent = Extract<AssistantMessageEvent, { type: 'text_delta' }>
export type ThinkingStartAssistantEvent = Extract<AssistantMessageEvent, { type: 'thinking_start' }>
export type ThinkingDeltaAssistantEvent = Extract<AssistantMessageEvent, { type: 'thinking_delta' }>
export type ToolCallStartAssistantEvent = Extract<AssistantMessageEvent, { type: 'toolcall_start' }>
export type ToolCallDeltaAssistantEvent = Extract<AssistantMessageEvent, { type: 'toolcall_delta' }>
export type ToolCallEndAssistantEvent = Extract<AssistantMessageEvent, { type: 'toolcall_end' }>

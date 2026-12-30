import type {
  AgentSteerDeliveryResult,
  HydratedAgentSendPayload,
  Message,
  MessageScheduledTaskOrigin,
  MessageSenderOrigin,
} from '@shared/types/agent'
import type { MessageChangeRequestWatchOrigin } from '@shared/types/change-request-watch'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import type { ContextCompactionResult, ContextUsageSnapshot } from '@shared/types/context-usage'
import type { AgentExtensionCommand } from '@shared/types/extension-command'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionDetail } from '@shared/types/session'
import type { SessionCapability } from '@shared/types/session-capability'
import type { MessageVisualizationCheckOrigin } from '@shared/types/visualization-check'
import type { AgentTransportEvent } from '@shared/types/stream'
import type { WaggleConfig, WaggleStreamMetadata, WaggleTurnEvent } from '@shared/types/waggle'
import { Context, type Effect } from 'effect'
import type { PreparedEnvironment } from '../domain/prepared-environment'
import type { AgentKernelRunMemory } from './agent-kernel-memory'
import type { AgentKernelUsageLimitPause } from './agent-kernel-usage-limit-pause'
import type {
  PendingDelegationSpecificationUpdate,
  PendingSessionOrchestrationUpdate,
} from './session-orchestration-update-repository'
import type { PiSnapshotProjection, ProjectedSessionNodeInput } from './session-repository'

export class AgentKernelMissingEntryError extends Error {
  readonly entryId: string

  constructor(entryId: string) {
    super(`Agent session entry is missing: ${entryId}`)
    this.name = 'AgentKernelMissingEntryError'
    this.entryId = entryId
  }
}

export function isAgentKernelMissingEntryError(
  error: unknown,
): error is AgentKernelMissingEntryError {
  return error instanceof AgentKernelMissingEntryError
}

export interface AgentKernelSessionSnapshot {
  readonly nodes: readonly ProjectedSessionNodeInput[]
  readonly activeNodeId: string | null
  /** Pass it on to `persistSnapshot` with the nodes (D6). */
  readonly piProjection?: PiSnapshotProjection
}

export interface AgentKernelRunControl {
  readonly steer: (
    payload: HydratedAgentSendPayload,
    origin?: { readonly sender?: MessageSenderOrigin },
  ) => Promise<AgentSteerDeliveryResult>
}

export interface AgentKernelRunInput {
  readonly preparedEnvironment?: PreparedEnvironment
  /**
   * Read with `BOUNDED_TOOL_OUTPUT`: a large tool result in `messages` holds a note in place of
   * its output. The kernel takes the conversation from the Pi session file, never from here.
   */
  readonly session: SessionDetail
  readonly runId: string
  readonly payload: HydratedAgentSendPayload
  readonly model: SupportedModelId
  readonly runAuthorizationOverride?: AgentAuthorizationMode
  readonly authorityCallerId?: string
  readonly agentInstructions?: string
  readonly sessionIdentityContext?: string
  /** Run-scoped Host identity, delivered per Run outside the cacheable system prompt. */
  readonly runIdentityContext?: string
  /** The Scheduled task whose run sent this Run's request, recorded with its prompt message. */
  readonly scheduledTask?: MessageScheduledTaskOrigin
  /** The Change request watch whose wake sent this Run's request, recorded with its prompt message. */
  readonly changeRequestWatch?: MessageChangeRequestWatchOrigin
  /** The failed Visualization check whose automatic Follow-up sent this Run's request, recorded with its prompt message. */
  readonly visualizationCheck?: MessageVisualizationCheckOrigin
  /** Non-desktop caller that sent this Run's prompt (omitted for `gui:local-user`). */
  readonly sender?: MessageSenderOrigin
  /** Prompt with the Host's Hive wake message instead of a user message (`hive-wake-prompt.ts`). */
  readonly hiveWake?: true
  readonly peerAgentReports?: readonly PeerAgentReportContext[]
  readonly onPeerAgentReportsDelivered?: (reportIds: readonly string[]) => void
  readonly orchestrationUpdates?: readonly PendingSessionOrchestrationUpdate[]
  readonly onOrchestrationUpdatesDelivered?: (updateIds: readonly string[]) => void
  readonly delegationSpecificationUpdates?: readonly PendingDelegationSpecificationUpdate[]
  readonly onDelegationSpecificationUpdatesDelivered?: (updateIds: readonly string[]) => void
  readonly toolAllowlist?: readonly string[]
  readonly skillAllowlist?: readonly string[]
  readonly mcpServerAllowlist?: readonly string[]
  readonly sessionCapabilities?: readonly SessionCapability[]
  readonly modelMultiAgentEnabled?: boolean
  readonly compactionThresholdPercent?: number
  /** The user's Chat instructions; a Chat's agent gets them after its opening (ADR 0076). */
  readonly chatInstructions?: string
  /** The Run's Memory (#622): its opening notes and note tools; absent when the Run gets none. */
  readonly memory?: AgentKernelRunMemory
  /** A classic Run's usage-limit pause (ADR 0092); absent, a usage limit fails the Run. */
  readonly usageLimitPause?: AgentKernelUsageLimitPause
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly agentDefinitionToggles?: Readonly<Record<string, boolean>>
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
  readonly signal: AbortSignal
  readonly onEvent: (event: AgentTransportEvent) => void
  readonly onControlAvailable?: (control: AgentKernelRunControl) => void
  readonly onWorktreeLaunch?: (progress: WorktreeLaunchProgress) => void
  readonly waggle?: AgentKernelWaggleRunOptions
}

export interface PeerAgentReportContext {
  readonly reportId: string
  readonly correlationId: string
  readonly replyToReportId?: string
  readonly sourceSessionId: string
  readonly sourceRunId?: string
  readonly authoredBy: string
  readonly content: string
  readonly requestReply: boolean
  readonly createdAt: number
}

export interface AgentKernelWaggleRunOptions {
  readonly config: WaggleConfig
  readonly inheritedModel: SupportedModelId
  readonly onWaggleEvent: (event: AgentTransportEvent, meta: WaggleStreamMetadata) => void
  readonly onTurnEvent: (event: WaggleTurnEvent) => void
}

export interface AgentKernelRunResult {
  readonly newMessages: readonly Message[]
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly sessionSnapshot: AgentKernelSessionSnapshot
  readonly aborted?: boolean
  readonly terminalError?: string
}

export interface AgentKernelSessionSnapshotResult {
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly sessionSnapshot: AgentKernelSessionSnapshot
}

export interface AgentKernelCompactResult extends ContextCompactionResult {
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly sessionSnapshot: AgentKernelSessionSnapshot
}

export interface CreateAgentKernelSessionInput {
  readonly projectPath: string
}

export interface CreateAgentKernelSessionResult {
  readonly piSessionId: string
  readonly piSessionFile?: string
}

export interface AgentKernelSessionInput {
  /** May be a `BOUNDED_TOOL_OUTPUT` read, as for a Run: do not read tool output from `messages`. */
  readonly session: SessionDetail
  readonly model: SupportedModelId
  readonly compactionThresholdPercent?: number
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
}

export interface CompactAgentKernelSessionInput extends AgentKernelSessionInput {
  readonly customInstructions?: string
  readonly signal?: AbortSignal
  readonly onEvent?: (event: AgentTransportEvent) => void
}

export interface NavigateAgentKernelSessionInput extends AgentKernelSessionInput {
  readonly targetNodeId: string
  readonly summarize?: boolean
  readonly customInstructions?: string
}

export type AgentKernelForkPosition = 'before' | 'at'

export interface ForkAgentKernelSessionInput extends AgentKernelSessionInput {
  readonly targetNodeId: string
  readonly position: AgentKernelForkPosition
  /** What the caller asked for, as a refusal names it: a fork, or a clone of the Session. */
  readonly copy?: 'fork' | 'clone'
  /**
   * Runs once the fork's file is named and before it is written, so a caller can record the file
   * first: a stop between the two then leaves a file the caller knows of, never an orphan.
   */
  readonly beforeWritingFork?: (piSessionFile: string) => Effect.Effect<void, Error>
}

export interface AgentKernelNavigateTreeResult {
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly sessionSnapshot: AgentKernelSessionSnapshot
  readonly editorText?: string
  readonly cancelled: boolean
}

export interface AgentKernelForkSessionResult {
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly sessionSnapshot: AgentKernelSessionSnapshot
  readonly editorText?: string
  readonly cancelled: boolean
  /**
   * The source node each fork node was copied from. A fork's nodes get ids of their own, so
   * per-node data kept outside the Pi file follows its source through this map.
   */
  readonly sourceNodeIdByNodeId?: ReadonlyMap<string, string>
}

export interface AgentKernelServiceShape {
  readonly run: (input: AgentKernelRunInput) => Effect.Effect<AgentKernelRunResult, Error>
  readonly createSession: (
    input: CreateAgentKernelSessionInput,
  ) => Effect.Effect<CreateAgentKernelSessionResult, Error>
  readonly getContextUsage: (
    input: AgentKernelSessionInput,
  ) => Effect.Effect<ContextUsageSnapshot | null, Error>
  /** The commands the Session's Pi extensions register (`pi.registerCommand`). */
  readonly listExtensionCommands: (
    input: AgentKernelSessionInput,
  ) => Effect.Effect<readonly AgentExtensionCommand[], Error>
  readonly compact: (
    input: CompactAgentKernelSessionInput,
  ) => Effect.Effect<AgentKernelCompactResult, Error>
  readonly navigateTree: (
    input: NavigateAgentKernelSessionInput,
  ) => Effect.Effect<AgentKernelNavigateTreeResult, Error>
  readonly forkSession: (
    input: ForkAgentKernelSessionInput,
  ) => Effect.Effect<AgentKernelForkSessionResult, Error>
  readonly getSessionSnapshot: (
    input: AgentKernelSessionInput,
  ) => Effect.Effect<AgentKernelSessionSnapshotResult, Error>
}

export class AgentKernelService extends Context.Service<
  AgentKernelService,
  AgentKernelServiceShape
>()('@openwaggle/AgentKernelService') {}

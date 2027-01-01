import type {
  AgentSendPayload,
  HydratedAttachment,
  Message,
  MessageScheduledTaskOrigin,
  MessageSenderOrigin,
} from '@shared/types/agent'
import type { MessageChangeRequestWatchOrigin } from '@shared/types/change-request-watch'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import type { SessionId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionCapability } from '@shared/types/session-capability'
import type { MessageVisualizationCheckOrigin } from '@shared/types/visualization-check'
import type { ThinkingLevel } from '@shared/types/settings'
import type { AgentTransportEvent } from '@shared/types/stream'
import type {
  AgentKernelRunControl,
  PeerAgentReportContext,
} from '../../ports/agent-kernel-service'
import type {
  PendingDelegationSpecificationUpdate,
  PendingSessionOrchestrationUpdate,
} from '../../ports/session-orchestration-update-repository'
import type { PersistedRunResourceNodes } from '../session-resource-node-mapping'

export interface AgentRunInput {
  readonly sessionId: SessionId
  readonly runId: string
  readonly payload: AgentSendPayload
  readonly hydratedAttachments?: readonly HydratedAttachment[]
  readonly model: SupportedModelId
  /** This Run's thinking level when it differs from the Session's (a Heartbeat's own, #388). */
  readonly thinkingLevel?: ThinkingLevel
  readonly runAuthorizationOverride?: AgentAuthorizationMode
  readonly authorityCallerId?: string
  readonly agentInstructions?: string
  readonly sessionIdentityContext?: string
  readonly runIdentityContext?: string
  /** The Scheduled task whose run sent this Run's request, recorded with its prompt message. */
  readonly scheduledTask?: MessageScheduledTaskOrigin
  /** The Change request watch whose wake sent this Run's request, recorded with its prompt message. */
  readonly changeRequestWatch?: MessageChangeRequestWatchOrigin
  /** The failed Visualization check whose automatic Follow-up started this Run, recorded with its prompt message. */
  readonly visualizationCheck?: MessageVisualizationCheckOrigin
  /** Non-desktop caller that sent this Run's prompt (omitted for `gui:local-user`). */
  readonly sender?: MessageSenderOrigin
  /** The Run's Session is a Worker: it has a parent Session. */
  readonly worker?: true
  /** The Session's Agent definition says `memory: false`: the Run gets no notes (#622). */
  readonly agentMemoryOff?: true
  /**
   * The Host started this Run on an idle parent because Worker results arrived: its prompt is a
   * Host-authored message, not a user message (`hive-parent-wake.ts`).
   */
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
  readonly signal: AbortSignal
  readonly onEvent: (event: AgentTransportEvent) => void
  readonly onControlAvailable?: (control: AgentKernelRunControl) => void
  readonly onWorktreeLaunch?: (progress: WorktreeLaunchProgress) => void
  readonly onTitleAssigned?: (title: string) => void
}

interface AgentRunResultBase {
  readonly assignedTitle?: string
  readonly resourceMessages?: PersistedRunResourceNodes['resourceMessages']
  readonly resourceNodeIds?: PersistedRunResourceNodes['resourceNodeIds']
  readonly resourceBranchIds?: PersistedRunResourceNodes['resourceBranchIds']
}

export type AgentRunResult =
  | (AgentRunResultBase &
      PersistedRunResourceNodes & {
        readonly outcome: 'success'
        readonly newMessages: readonly Message[]
      })
  | (AgentRunResultBase & { readonly outcome: 'aborted' })
  | (AgentRunResultBase & {
      readonly outcome: 'invalid-model'
      readonly message: string
      readonly code: string
    })
  | (AgentRunResultBase & {
      readonly outcome: 'not-found'
      readonly message: string
      readonly code: string
    })
  | (AgentRunResultBase & {
      readonly outcome: 'error'
      readonly message: string
      readonly code: string
      readonly transportEmitted?: boolean
    })

export interface ActiveRunIdentity {
  readonly sessionId: SessionId
  readonly runId: string
}

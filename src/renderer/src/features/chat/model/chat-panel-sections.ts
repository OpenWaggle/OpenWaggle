import type { AgentSendPayload } from '@shared/types/agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type {
  RepositoryPath,
  SessionBranchId,
  SessionId,
  SessionNodeId,
  SupportedModelId,
  WorkingPath,
} from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type { SessionDetail } from '@shared/types/session'
import type { SkillDiscoveryItem } from '@shared/types/standards'
import type { AgentTransportCustomEvent } from '@shared/types/stream'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import type { WaggleCollaborationStatus, WagglePreset } from '@shared/types/waggle'
import type { AgentChatStatus, AgentCompactionStatus } from '../hooks/useAgentChat'
import type { PendingSend } from '../lib/optimistic-user-message'
import type { SessionForkTarget } from '../lib/session-fork-targets'
import type { TranscriptRemoteHistory } from '../lib/transcript-remote-history'
import type { AgentInteractionEvent, ChatRow } from '../lib/types-chat-row'

/**
 * `loading` while the selected Session's detail or transcript has not hydrated yet, which must never
 * render the Welcome screen (ADR 0036).
 */
export type ChatTranscriptState = 'no-session' | 'loading' | 'ready'

export interface ChatTranscriptSectionState {
  readonly transcriptState?: ChatTranscriptState
  /** When the Session was created, for the transcript's start marker. */
  readonly sessionCreatedAt?: number | null
  /** History the Host still holds above the loaded transcript window (ADR 0036, B5). */
  readonly remoteHistory?: TranscriptRemoteHistory | null
  readonly messages: UIMessage[]
  readonly isLoading: boolean
  readonly projectPath: string | null
  readonly worktreePath: string | null
  /** The root the workspace file view opens relative paths against. */
  readonly workingPath: string | null
  readonly recentProjects: readonly string[]
  readonly activeSessionId: SessionId | null
  readonly activeBranchId?: SessionBranchId | null
  /** Exact persisted workspace path rendered for this branch or deep-linked node. */
  readonly activePathNodeIds?: readonly string[]
  readonly chatRows: ChatRow[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  /** The ID of the last user message used to identify stable session hydration for scroll restore. */
  readonly lastUserMessageId: string | null
  /** Monotonic streaming signal used by scroll-follow without rescanning the full transcript. */
  readonly streamSignalVersion: number
  /** A send the transcript has not held near the top yet; consumed by the viewport. */
  readonly pendingSend: PendingSend | null
  /** Clears `pendingSend` once the viewport has held the sent message. */
  readonly onPendingSendConsumed: () => void
  onOpenProject: () => Promise<void>
  onSelectProjectPath: (path: string) => void
  onRetryText: (content: string) => Promise<void>
  onOpenSettings: () => void
  onDismissError: (errorId: string | null) => void
  onDismissInterruptedRun: (runId: string, branchId: SessionBranchId) => void
  onBranchFromMessage: (messageId: string) => void
  /** Absent in a Chat, which has no project to fork into yet (ADR 0076). */
  onForkFromMessage?: (messageId: string) => void
  /** Copies the conversation through a turn's reply into a new Session. Absent in a Chat. */
  onForkFromResponse?: (messageId: string) => void
  /** Offered by a root Session that is in no Parallel Waggle group (Ask other models). */
  onAskOtherModels?: (messageId: string) => void
  /**
   * The Host holds the Session, from a send until its Run settles (which outlasts the transcript's
   * own loading state) or while a compaction runs, so no branch or copy is offered.
   */
  readonly copiesBlocked: boolean
  onViewTurnDiff: (messageId: string, filePath?: string) => void
  readonly turnAnchorMessageIds: ReadonlySet<string>
  /** Turn checkpoints keyed by their anchored terminal assistant message id (ADR 0034). */
  readonly turnsByAnchorNodeId: ReadonlyMap<string, TurnCheckpointSummary>
  onToggleTurnFold: (turnKey: string) => void
}

export interface ChatComposerSectionState {
  readonly activeSessionId: SessionId | null
  readonly projectPath?: string | null
  readonly recentProjects: readonly string[]
  readonly session: SessionDetail | null
  readonly sessionDetailPending: boolean
  readonly isFirstMessage: boolean
  readonly waggleStatus: WaggleCollaborationStatus
  readonly slashCommandMenuOpen: boolean
  readonly slashSkills: readonly SkillDiscoveryItem[]
  readonly isLoading: boolean
  readonly status: AgentChatStatus
  readonly compactionStatus: AgentCompactionStatus | null
  readonly forkSelectorOpen: boolean
  readonly forkTargets: readonly SessionForkTarget[]
  onStopCollaboration: () => void
  onSelectSkill: (skillId: string, skillName?: string) => void
  onStartWaggle: (preset: WagglePreset) => void
  onSendWithWaggle: (payload: AgentSendPayload) => Promise<void>
  onSteer: (messageId: string) => Promise<void>
  onCancel: () => void
  onToast: (message: string) => void
  onSkipBranchSummary: () => void
  onSummarizeBranch: () => void
  onStartCustomBranchSummary: () => void
  onCancelBranchSummary: () => void
  onOpenForkSelector: () => void
  onCloseForkSelector: () => void
  onSelectForkTarget: (target: SessionForkTarget) => void
  onCloneToNewSession: () => void
  onOpenProject: () => Promise<void>
  onSelectProjectPath: (path: string) => void
  onSetAuthorizationMode: (authorizationMode: AgentAuthorizationMode | null) => Promise<void>
}

export interface ChatDiffSectionState {
  readonly session: SessionDetail | null
  /** The working tree this panel reads and mutates (a Session worktree in worktree mode). */
  readonly workingPath: WorkingPath | null
  /** The repository the session belongs to, for telling a worktree apart from the checkout. */
  readonly repositoryPath: RepositoryPath | null
  readonly sessionId: SessionId | null
  onSendMessage: (content: string) => Promise<void>
}

/** What the Ask other models picker needs to ask about one message of the open Session. */
export interface AskOtherModelsRequest {
  readonly sessionId: SessionId
  /** The message of the person to ask about. */
  readonly messageNodeId: SessionNodeId
  /** The start of that message, so the person sees what is sent. */
  readonly excerpt: string
  /** The Session's project, whose default Lineup applies; null for a Chat. */
  readonly projectPath: string | null
  /** The Session's own model: it is already in the group as an Attempt, so it is not preselected. */
  readonly sourceModel: SupportedModelId | null
  readonly onClose: () => void
}

export interface ChatPanelSections {
  readonly transcript: ChatTranscriptSectionState
  readonly composer: ChatComposerSectionState
  readonly diff: ChatDiffSectionState
  readonly agentInteractions: readonly AgentLoopInteraction[]
  readonly agentCustomMessages: readonly AgentTransportCustomEvent[]
  readonly agentInteractionEvents: readonly AgentInteractionEvent[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  /** Ask other models, while its picker is open (`AskOtherModelsDialog`). */
  readonly askOtherModels?: AskOtherModelsRequest
  onRespondAgentInteraction: (
    interaction: AgentLoopInteraction,
    response: AgentLoopInteractionResponse,
  ) => Promise<void>
}

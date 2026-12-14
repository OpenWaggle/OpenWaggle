import type { AgentSendPayload } from '@shared/types/agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { SkillDiscoveryItem } from '@shared/types/standards'
import type { WaggleCollaborationStatus } from '@shared/types/waggle'
import type { AgentChatStatus, AgentCompactionStatus } from '@/features/chat/hooks/useAgentChat'
import type { useStreamingPhase } from '@/features/chat/hooks/useStreamingPhase'
import {
  insertSkillReferenceAtActiveSlash,
  insertWagglePresetAtActiveSlash,
} from '@/features/composer/lib'
import type { SessionForkTarget } from '../lib/session-fork-targets'

export interface ComposerSectionParams {
  readonly isLoading: boolean
  readonly isSteering: boolean
  readonly status: AgentChatStatus
  readonly compactionStatus: AgentCompactionStatus | null
  readonly activeSessionId: SessionId | null
  readonly projectPath?: string | null
  readonly recentProjects: readonly string[]
  readonly session: SessionDetail | null
  readonly sessionDetailPending: boolean
  readonly isFirstMessage: boolean
  readonly waggleStatus: WaggleCollaborationStatus
  readonly slashCommandMenuOpen: boolean
  readonly slashSkills: readonly SkillDiscoveryItem[]
  readonly forkSelectorOpen: boolean
  readonly forkTargets: readonly SessionForkTarget[]
  readonly phase: ReturnType<typeof useStreamingPhase>
  readonly stop: () => void
  readonly showToast: (message: string) => void
  readonly handleSteer: (messageId: string) => Promise<void>
  readonly handleSendWithWaggle: (payload: AgentSendPayload) => Promise<void>
  readonly handleStopCollaboration: () => void
  readonly handleSkipBranchSummary: () => void
  readonly handleSummarizeBranch: () => void
  readonly handleStartCustomBranchSummary: () => void
  readonly handleCancelBranchSummary: () => void
  readonly handleOpenForkSelector: () => void
  readonly handleCloseForkSelector: () => void
  readonly handleSelectForkTarget: (target: SessionForkTarget) => void
  readonly handleCloneToNewSession: () => void
  /** Sends the last user message again, as a failed turn's Retry; absent when there is none. */
  readonly retryLastRun?: () => Promise<void>
  readonly handleOpenProject: () => Promise<void>
  readonly handleSelectProjectPath: (path: string) => void
  readonly handleSetAuthorizationMode: (
    authorizationMode: AgentAuthorizationMode | null,
  ) => Promise<void>
}

/** Closes over nothing but the composer store singleton — hoisted to module scope. */
function handleSelectSkill(skillId: string, skillName?: string) {
  insertSkillReferenceAtActiveSlash(skillId, skillName ?? skillId)
}

export function useComposerSection(params: ComposerSectionParams) {
  const {
    isLoading,
    isSteering,
    status,
    compactionStatus,
    activeSessionId,
    recentProjects,
    waggleStatus,
    slashCommandMenuOpen,
    slashSkills,
    forkSelectorOpen,
    forkTargets,
    phase,
    stop,
    showToast,
    handleSteer,
    handleSendWithWaggle,
    handleStopCollaboration,
    handleSkipBranchSummary,
    handleSummarizeBranch,
    handleStartCustomBranchSummary,
    handleCancelBranchSummary,
    handleOpenForkSelector,
    handleCloseForkSelector,
    handleSelectForkTarget,
    handleCloneToNewSession,
    handleOpenProject,
    handleSelectProjectPath,
    handleSetAuthorizationMode,
  } = params

  const isFirstMessage = params.isFirstMessage

  return {
    activeSessionId,
    projectPath: params.projectPath ?? params.session?.projectPath ?? null,
    recentProjects,
    session: params.session,
    sessionDetailPending: params.sessionDetailPending,
    isFirstMessage,
    waggleStatus,
    slashCommandMenuOpen,
    slashSkills,
    forkSelectorOpen,
    forkTargets,
    isLoading: isLoading || isSteering || phase.current !== null,
    status,
    compactionStatus,
    onStopCollaboration: handleStopCollaboration,
    onSelectSkill: handleSelectSkill,
    onStartWaggle: insertWagglePresetAtActiveSlash,
    onSendWithWaggle: handleSendWithWaggle,
    onSteer: handleSteer,
    onCancel: stop,
    onToast: showToast,
    onSkipBranchSummary: handleSkipBranchSummary,
    onSummarizeBranch: handleSummarizeBranch,
    onStartCustomBranchSummary: handleStartCustomBranchSummary,
    onCancelBranchSummary: handleCancelBranchSummary,
    onOpenForkSelector: handleOpenForkSelector,
    onCloseForkSelector: handleCloseForkSelector,
    onSelectForkTarget: handleSelectForkTarget,
    onCloneToNewSession: handleCloneToNewSession,
    onOpenProject: handleOpenProject,
    onSelectProjectPath: handleSelectProjectPath,
    onSetAuthorizationMode: handleSetAuthorizationMode,
    ...(params.retryLastRun === undefined ? {} : { onRetryLastRun: params.retryLastRun }),
  }
}

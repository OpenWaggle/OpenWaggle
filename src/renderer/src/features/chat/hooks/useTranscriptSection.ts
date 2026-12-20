import { isChatSession } from '@shared/domain/chat-session'
import type { SessionBranchId, SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionDetail, SessionWorkspace } from '@shared/types/session'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import type { AgentTransportCustomEvent } from '@shared/types/stream'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import type { WaggleCollaborationStatus } from '@shared/types/waggle'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import type { useStreamingPhase } from '@/features/chat/hooks/useStreamingPhase'
import { useWaggleMetadataLookup } from '@/features/chat/hooks/useWaggleMetadataLookup'
import { useBackgroundRunStore } from '@/features/chat/state/background-run-store'
import { useRunExtensionStatus } from '@/features/chat/state/extension-status-store'
import { useFirstSendPendingStore } from '@/features/chat/state/first-send-pending-store'
import { useIsRunFinishing } from '@/features/chat/state/run-finishing-store'
import { selectExpandedTurnKeys, useTurnFoldStore } from '@/features/chat/state/turn-fold-store'
import { useSessionStore } from '@/features/sessions/state'
import {
  mergeCustomMessages,
  mergeInteractionEvents,
  readAgentLoopEventsFromWorkspace,
} from '../lib/agent-loop-transcript-events'
import { areCopiesBlocked } from '../lib/copies-blocked'
import { isHiveWakeRunError } from '../lib/hive-wake-run-error'
import { retryableLastUserMessage } from '../lib/retryable-last-user-message'
import { resolveTranscriptMessages } from '../lib/session-workspace-transcript'
import { remoteTranscriptHistory, workspacePathNodeIds } from '../lib/transcript-remote-history'
import { expandedTurnKeysWithAliases, persistedUserMessageAliases } from '../lib/turn-fold-aliases'
import type { AgentInteractionEvent } from '../lib/types-chat-row'
import type { PendingSend } from '../model'
import type { AgentCompactionStatus } from './useAgentChat.types'
import { useChatRows } from './useChatRows'
import { useReplacedTranscriptRefresh } from './useReplacedTranscriptRefresh'
import { useLatestRunLostWithHost, useShownInterruptedRun } from './useShownInterruptedRun'
import { useTurnFailureCard } from './useTurnFailureCard'

/**
 * A selected Session is loading until its detail arrived and, when it has messages, until they
 * reached the transcript: hydration runs in an effect one render after the detail lands.
 */
function resolveTranscriptState(
  sessionId: SessionId | null,
  session: SessionDetail | null,
  transcriptMessages: readonly UIMessage[],
) {
  if (!sessionId) return 'no-session' as const
  if (!session || String(session.id) !== String(sessionId)) return 'loading' as const
  if (session.messages.length > 0 && transcriptMessages.length === 0) return 'loading' as const
  return 'ready' as const
}

/** A Chat has no project to fork into yet (ADR 0076), so its transcript offers no fork. */
function transcriptForkActions(
  session: SessionDetail | null,
  onForkFromMessage: (messageId: string) => void,
  onForkFromResponse: (messageId: string) => void,
) {
  return session && isChatSession(session) ? {} : { onForkFromMessage, onForkFromResponse }
}

function displayedWorkspaceSelection(
  workspace: SessionWorkspace | null,
  sessionId: SessionId | null,
) {
  if (!workspace || workspace.tree.session.id !== sessionId) {
    return { branchId: null, pathNodeIds: [] }
  }
  return {
    branchId: workspace.activeBranchId,
    pathNodeIds: workspacePathNodeIds(workspace),
  }
}

export interface TranscriptSectionParams {
  readonly messages: UIMessage[]
  readonly customMessages: readonly AgentTransportCustomEvent[]
  readonly interactionEvents: readonly AgentInteractionEvent[]
  readonly isLoading: boolean
  readonly isSteering: boolean
  readonly error: Error | undefined
  readonly streamSignalVersion: number
  readonly projectPath: string | null
  readonly recentProjects: readonly string[]
  readonly activeSessionId: SessionId | null
  readonly activeSession: SessionDetail | null
  readonly model: SupportedModelId | undefined
  readonly waggleStatus: WaggleCollaborationStatus
  readonly phase: ReturnType<typeof useStreamingPhase>
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  readonly handleOpenProject: () => Promise<void>
  readonly handleSelectProjectPath: (path: string) => void
  readonly handleSendText: (content: string) => Promise<void>
  readonly openSettings: () => void
  readonly handleDismissInterruptedRun: (runId: string, branchId: SessionBranchId) => void
  readonly handleBranchFromMessage: (messageId: string) => void
  readonly handleForkFromMessage: (messageId: string) => void
  readonly handleForkFromResponse: (messageId: string) => void
  readonly handleViewTurnDiff: (messageId: string, filePath?: string) => void
  readonly turnAnchorMessageIds: ReadonlySet<string>
  readonly turnsByAnchorNodeId: ReadonlyMap<string, TurnCheckpointSummary>
  /** Durable per-turn durations keyed by terminal assistant message id (turn checkpoints). */
  readonly turnDurationsByAnchorMessageId?: ReadonlyMap<string, number>
  readonly runStoppersByAnchorMessageId?: ReadonlyMap<string, SessionRunStopper>
  readonly pendingSend: PendingSend | null
  readonly onPendingSendConsumed: () => void
  readonly compactionStatus: AgentCompactionStatus | null
}

/** The move of the open Session from Chats to a project, which its transcript marks (ADR 0076). */
function movedFromChatOf(session: SessionDetail | null, sessionId: SessionId | null) {
  const moved = session?.id === sessionId ? session?.movedFromChat : undefined
  return moved ? { movedFromChat: moved } : {}
}

/** The shown path ends the Session's latest turn, loaded and with no Run working on it. */
function showsSettledTurn(
  state: ReturnType<typeof resolveTranscriptState>,
  loading: boolean,
  draftBranchSourceNodeId: string | null,
) {
  // A branch drafted from an older reply ends at that reply, not at the latest turn.
  return state === 'ready' && !loading && draftBranchSourceNodeId === null
}

function isTranscriptLoading(flags: {
  readonly isLoading: boolean
  readonly isFinishing: boolean
  readonly isSteering: boolean
}) {
  if (flags.isSteering) return true
  return flags.isLoading && !flags.isFinishing
}

export function useTranscriptSection(params: TranscriptSectionParams) {
  const {
    messages,
    customMessages,
    interactionEvents,
    isLoading,
    isSteering,
    error,
    streamSignalVersion,
    projectPath,
    recentProjects,
    activeSessionId,
    activeSession,
    model,
    phase,
    extensionRegistry,
    extensionProjectPaths,
    handleOpenProject,
    handleSelectProjectPath,
    handleSendText,
    openSettings,
    handleDismissInterruptedRun,
    handleBranchFromMessage,
    handleForkFromMessage,
    handleForkFromResponse,
    pendingSend,
    onPendingSendConsumed,
    compactionStatus,
  } = params

  const activeWorkspace = useSessionStore((state) => state.activeWorkspace)
  const worktreeLaunch = useBackgroundRunStore((state) =>
    activeSessionId ? (state.worktreeLaunchBySessionId.get(activeSessionId) ?? null) : null,
  )
  const firstSendPending = useFirstSendPendingStore((state) =>
    activeSessionId ? state.ids.has(activeSessionId) : false,
  )
  const draftBranch = useSessionStore((state) => state.draftBranch)
  const loadEarlierTranscript = useSessionStore((state) => state.loadEarlierTranscript)
  const loadTranscriptThrough = useSessionStore((state) => state.loadTranscriptThrough)
  const draftBranchSourceNodeId =
    activeSessionId &&
    draftBranch?.sessionId &&
    String(draftBranch.sessionId) === String(activeSessionId)
      ? draftBranch.sourceNodeId
      : null

  // The agent is done while the Host settles its Run: the reply is not streaming any more.
  const isFinishing = useIsRunFinishing(activeSessionId)
  const extensionStatus = useRunExtensionStatus(activeSessionId)
  const transcriptLoading = isTranscriptLoading({ isLoading, isFinishing, isSteering })
  useReplacedTranscriptRefresh({ activeSessionId, activeSession, activeWorkspace, isLoading })
  const transcriptMessages = resolveTranscriptMessages({
    activeSessionId,
    ...(activeSession ? { activeSessionUpdatedAt: activeSession.updatedAt } : {}),
    activeWorkspace,
    messages,
    draftBranchSourceNodeId,
  })
  const persistedAgentLoopEvents = activeWorkspace
    ? readAgentLoopEventsFromWorkspace(activeWorkspace)
    : { customMessages: [], interactionEvents: [], anchorMessageIdByEventKey: undefined }
  const mergedCustomMessages = mergeCustomMessages(
    persistedAgentLoopEvents.customMessages,
    customMessages,
  )
  const mergedInteractionEvents = mergeInteractionEvents(
    persistedAgentLoopEvents.interactionEvents,
    interactionEvents,
  )
  const waggleMetadataLookup = useWaggleMetadataLookup(
    activeSession,
    transcriptMessages,
    activeWorkspace,
  )
  const storedExpandedTurnKeys = useTurnFoldStore(selectExpandedTurnKeys(activeSessionId))
  // A completed turn's optimistic user id is replaced by its persisted one; keep its fold state.
  const expandedTurnKeys = expandedTurnKeysWithAliases(
    storedExpandedTurnKeys,
    persistedUserMessageAliases(messages, transcriptMessages),
  )
  const toggleTurnFold = useTurnFoldStore((state) => state.toggleTurnFold)
  const displayedSelection = displayedWorkspaceSelection(activeWorkspace, activeSessionId)
  const transcriptState = resolveTranscriptState(activeSessionId, activeSession, transcriptMessages)
  const failureCard = useTurnFailureCard(
    activeSessionId,
    error,
    transcriptMessages,
    waggleMetadataLookup,
    showsSettledTurn(transcriptState, transcriptLoading, draftBranchSourceNodeId),
  )

  const lastUserMessage = isHiveWakeRunError(error)
    ? null
    : retryableLastUserMessage(transcriptMessages)
  const interruptedRun = useShownInterruptedRun(activeSessionId, activeWorkspace, model)
  const latestRunLostWithHost = useLatestRunLostWithHost(activeSessionId, activeWorkspace)

  const chatRows = useChatRows({
    messages: transcriptMessages,
    customMessages: mergedCustomMessages,
    interactionEvents: mergedInteractionEvents,
    agentLoopAnchorMessageIds: persistedAgentLoopEvents.anchorMessageIdByEventKey,
    isLoading: transcriptLoading,
    isFinishing,
    error: failureCard.error,
    lastUserMessage,
    dismissedError: failureCard.dismissedError,
    sessionId: activeSessionId,
    model,
    waggleMetadataLookup,
    phase,
    interruptedRun,
    latestRunLostWithHost,
    worktreeLaunch,
    firstSendPending,
    compactionStatus,
    // Compaction anchors count the chat's messages, not the transcript window's.
    compactionAnchorMessages: messages,
    expandedTurnKeys,
    turnDurationsByAnchorMessageId: params.turnDurationsByAnchorMessageId,
    runStoppersByAnchorMessageId: params.runStoppersByAnchorMessageId,
    extensionStatus,
    ...movedFromChatOf(activeSession, activeSessionId),
  })

  function handleToggleTurnFold(turnKey: string) {
    toggleTurnFold(activeSessionId, turnKey)
  }

  // The latest user message: session-restore identity gating, and the row a pending send holds.
  const lastUserMessageId = (() => {
    for (let i = transcriptMessages.length - 1; i >= 0; i -= 1) {
      if (transcriptMessages[i]?.role === 'user') return transcriptMessages[i]?.id ?? null
    }
    return null
  })()

  return {
    transcriptState,
    sessionCreatedAt: activeSession?.createdAt ?? null,
    remoteHistory: remoteTranscriptHistory({
      workspace: activeWorkspace,
      sessionId: activeSessionId,
      loadEarlier: loadEarlierTranscript,
      loadThrough: loadTranscriptThrough,
    }),
    messages: transcriptMessages,
    isLoading: transcriptLoading,
    projectPath,
    worktreePath: activeSession?.worktreePath ?? null,
    workingPath: resolveSessionWorkingDir(activeSession, projectPath),
    recentProjects,
    activeSessionId,
    activeBranchId: displayedSelection.branchId,
    activePathNodeIds: displayedSelection.pathNodeIds,
    chatRows,
    extensionRegistry,
    extensionProjectPaths,
    onOpenProject: handleOpenProject,
    onSelectProjectPath: handleSelectProjectPath,
    onRetryText: handleSendText,
    onOpenSettings: openSettings,
    onDismissError: failureCard.dismiss,
    onDismissInterruptedRun: handleDismissInterruptedRun,
    onBranchFromMessage: handleBranchFromMessage,
    ...transcriptForkActions(activeSession, handleForkFromMessage, handleForkFromResponse),
    copiesBlocked: areCopiesBlocked({ isLoading, isFinishing, compactionStatus }),
    onViewTurnDiff: params.handleViewTurnDiff,
    turnAnchorMessageIds: params.turnAnchorMessageIds,
    turnsByAnchorNodeId: params.turnsByAnchorNodeId,
    onToggleTurnFold: handleToggleTurnFold,
    lastUserMessageId,
    streamSignalVersion,
    pendingSend,
    onPendingSendConsumed,
  }
}

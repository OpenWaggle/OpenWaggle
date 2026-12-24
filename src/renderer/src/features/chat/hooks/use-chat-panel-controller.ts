import type { WaggleCollaborationStatus } from '@shared/types/waggle'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useAgentChat } from '@/features/chat/hooks/useAgentChat'
import { useSendMessage } from '@/features/chat/hooks/useSendMessage'
import { useSessionFollowUpQueue } from '@/features/chat/hooks/useSessionFollowUpQueue'
import { useStreamingPhase } from '@/features/chat/hooks/useStreamingPhase'
import { turnRefreshToken, useTurnReveal } from '@/features/chat/hooks/useTurnReveal'
import { isCompactionRunning } from '@/features/chat/lib/compaction-lifecycle'
import { useSkills } from '@/features/skills/hooks'
import { useWaggleChat } from '@/features/waggle/hooks'
import { useWaggleStore } from '@/features/waggle/state'
import { extensionContributionsQueryOptions } from '@/queries/extensions'
import { buildDiffSection } from '../lib/diff-section'
import { trackRoutedNode } from '../lib/follow-branch-head'
import { setComposerSessionAuthorizationMode } from '../lib/session-authorization-mode-action'
import { sendStarterPrompt } from '../lib/starter-prompt-action'
import type { ChatPanelSections } from '../model'
import { useComposerProjectPathFrom } from '../state/composer-project-path'
import { usePendingSend } from '../state/pending-send-store'
import { useAskOtherModels } from './useAskOtherModels'
import { useBranchFromMessage } from './useBranchFromMessage'
import { useBranchSummaryWorkflow } from './useBranchSummaryWorkflow'
import { useChatPanelEnvironment } from './useChatPanelEnvironment'
import { useChatSendWorkflow } from './useChatSendWorkflow'
import { useComposerSection } from './useComposerSection'
import { useSessionCopyWorkflow } from './useSessionCopyWorkflow'
import { defaultThinkingLevelQueryOptions } from './useSessionThinkingLevel'
import { useSteerWorkflow } from './useSteerWorkflow'
import { useTranscriptSection } from './useTranscriptSection'
import { useVisualizationFollowUpDispatcher } from './useVisualizationFollowUpDispatcher'

export function useChatPanelSections() {
  const env = useChatPanelEnvironment()
  const router = useRouter()
  const {
    activeSessionId,
    activeSession,
    createSession,
    createChat,
    setActiveSession,
    refreshSession,
    setSessionAuthorizationMode,
  } = env.chat
  const pendingSends = usePendingSend(activeSessionId)
  const {
    activeWorkspace,
    clearDraftBranchForSession,
    slashCommandMenuOpen,
    draftBranch,
    handleDismissInterruptedRun,
    handleOpenProject,
    handleSelectProjectPath,
    loadSessions,
    model,
    navigate,
    openSettings,
    projectPath: savedProjectPath,
    recentProjects,
    refreshSessionWorkspace,
    showToast,
  } = env
  // What is open decides Chat or project, not the saved project, which the chat route clears for a
  // Chat in the background: a Chat read the project the person left while that write lagged.
  const projectPath = useComposerProjectPathFrom(savedProjectPath)
  // Reports its own failure in a toast, so the transcript and composer never await it.
  const selectProjectPath = (path: string) => {
    void handleSelectProjectPath(path)
  }

  const {
    messages,
    sendMessage,
    sendWaggleMessage,
    isLoading,
    status,
    stop,
    error,
    withDeferredSnapshotRefresh,
    previewSteeredUserTurn,
    streamSignalVersion,
    compactionStatus,
    agentInteractions,
    agentCustomMessages,
    agentInteractionEvents,
    respondAgentInteraction,
  } = useAgentChat(activeSessionId, activeSession, model)
  const followUpQueue = useSessionFollowUpQueue(activeSessionId)
  // What a draft shows without a pick; first send creates its Session at the level shown.
  const queryClient = useQueryClient()
  const { data: defaultThinkingLevel } = useQuery(defaultThinkingLevelQueryOptions())

  const { handleSend, handleSendText, handleSendWaggle } = useSendMessage({
    activeSessionId,
    model,
    openProjectPath: savedProjectPath,
    createSession,
    createChat,
    ...(defaultThinkingLevel === undefined ? {} : { defaultThinkingLevel }),
    readDefaultThinkingLevel: () =>
      queryClient.getQueryData(defaultThinkingLevelQueryOptions().queryKey),
    sendMessage,
    sendWaggleMessage,
  })

  useVisualizationFollowUpDispatcher({
    sessionId: activeSessionId,
    status,
    send: handleSend,
    enqueue: followUpQueue.enqueue,
    showToast,
  })

  useWaggleChat(activeSessionId)
  const phase = useStreamingPhase(activeSessionId)
  const { catalog } = useSkills(projectPath)
  const extensionProjectPaths = projectPath ? [projectPath] : []
  const { data: extensionRegistry = null } = useQuery(
    extensionContributionsQueryOptions(extensionProjectPaths, { sessionId: activeSessionId }),
  )

  const waggleStoreStatus = useWaggleStore((s) => s.status)
  const waggleActiveCollaborationId = useWaggleStore((s) => s.activeCollaborationId)
  const waggleConfigSessionId = useWaggleStore((s) => s.configSessionId)
  const startWaggleCollaboration = useWaggleStore((s) => s.startCollaboration)
  const stopWaggleCollaboration = useWaggleStore((s) => s.stopCollaboration)

  const waggleOwningId = waggleActiveCollaborationId ?? waggleConfigSessionId
  const waggleStatus: WaggleCollaborationStatus =
    waggleOwningId && waggleOwningId !== activeSessionId ? 'idle' : waggleStoreStatus
  const sessionCopy = useSessionCopyWorkflow({
    activeSessionId,
    activeWorkspace,
    messages,
    draftBranchSourceNodeId: draftBranch?.sourceNodeId ?? null,
    model,
    navigate,
    setActiveSession,
    loadSessions,
    refreshSession,
    refreshSessionWorkspace,
    showToast,
  })
  const branchSummary = useBranchSummaryWorkflow({
    activeSessionId,
    activeWorkspace,
    model,
    projectPath,
    navigate,
    loadSessions,
    refreshSession,
    refreshSessionWorkspace,
    clearDraftBranchForSession,
    showToast,
  })

  const sendWorkflow = useChatSendWorkflow({
    activeSessionId,
    branchSummary,
    clearDraftBranchForSession,
    draftBranch,
    extensionContributions: extensionRegistry,
    trackRoutedNode: (sessionId) => trackRoutedNode(router, sessionId),
    handleSend,
    handleSendWaggle,
    messages,
    model,
    phase,
    projectPath,
    refreshSession,
    refreshSessionWorkspace,
    sessionCopy,
    ...pendingSends.workflow,
    showToast,
    startWaggleCollaboration,
    stop,
    stopWaggleCollaboration,
    waggleStatus,
  })
  const { isSteering, handleSteer } = useSteerWorkflow({
    activeSessionId,
    followUps: followUpQueue.snapshot.items,
    isCompacting: isCompactionRunning(compactionStatus),
    previewSteeredUserTurn,
    promoteFollowUp: followUpQueue.promote,
    withDeferredSnapshotRefresh,
    showToast,
  })

  const handleBranchFromMessage = useBranchFromMessage({
    activeSessionId,
    activeWorkspace,
    messages,
    projectPath,
    navigate,
    refreshSessionWorkspace,
    switchComposerToDraftBranch: branchSummary.switchComposerToDraftBranch,
    showToast,
  })

  const askOtherModels = useAskOtherModels({
    activeSessionId,
    activeSession,
    activeWorkspace,
    messages,
    model,
    showToast,
  })

  const reveal = useTurnReveal(activeSessionId, navigate, turnRefreshToken(messages, isLoading))

  const transcript = useTranscriptSection({
    messages,
    customMessages: agentCustomMessages,
    interactionEvents: agentInteractionEvents,
    isLoading,
    isSteering,
    error,
    projectPath,
    recentProjects,
    activeSessionId,
    activeSession,
    model,
    waggleStatus,
    phase,
    extensionRegistry,
    extensionProjectPaths,
    handleOpenProject,
    handleSelectProjectPath: selectProjectPath,
    // The transcript sends text only from a failed turn's Retry and the first-run dialog.
    handleSendText: (content) =>
      sendStarterPrompt({ content, model, handleSendText: sendWorkflow.retryText, showToast }),
    openSettings,
    handleDismissInterruptedRun,
    handleBranchFromMessage,
    handleForkFromMessage: (messageId: string) =>
      void sessionCopy.forkMessageToNewSession(messageId),
    handleForkFromResponse: (messageId: string) =>
      void sessionCopy.forkResponseToNewSession(messageId),
    handleViewTurnDiff: reveal.handleViewTurnDiff,
    turnAnchorMessageIds: reveal.turnAnchorMessageIds,
    turnsByAnchorNodeId: reveal.turnsByAnchorNodeId,
    turnDurationsByAnchorMessageId: reveal.turnDurationsByAnchorMessageId,
    runStoppersByAnchorMessageId: reveal.runStoppersByAnchorMessageId,
    ...pendingSends.transcript,
    streamSignalVersion,
    compactionStatus,
  })

  const composer = useComposerSection({
    isLoading,
    isSteering,
    status,
    compactionStatus,
    forkSelectorOpen: sessionCopy.forkSelectorOpen,
    forkTargets: sessionCopy.forkTargets,
    activeSessionId,
    projectPath,
    recentProjects,
    session: activeSession,
    sessionDetailPending: activeSessionId !== null && activeSession === null,
    isFirstMessage: activeSessionId === null || (activeSession !== null && messages.length === 0),
    waggleStatus,
    slashCommandMenuOpen,
    slashSkills: catalog?.skills ?? [],
    phase,
    stop: sendWorkflow.cancelRun,
    showToast,
    handleSteer,
    handleSendWithWaggle: sendWorkflow.sendWithWaggle,
    handleStopCollaboration: sendWorkflow.stopCollaboration,
    handleSkipBranchSummary: branchSummary.skipBranchSummary,
    handleSummarizeBranch: () => void branchSummary.materializeBranchSummary(),
    handleStartCustomBranchSummary: branchSummary.startCustomBranchSummary,
    handleCancelBranchSummary: branchSummary.cancelBranchSummary,
    handleOpenForkSelector: sessionCopy.openForkSelector,
    handleCloseForkSelector: sessionCopy.closeForkSelector,
    handleSelectForkTarget: sessionCopy.selectForkTarget,
    handleCloneToNewSession: () => void sessionCopy.cloneCurrentSessionToNewSession(),
    handleOpenProject,
    handleSelectProjectPath: selectProjectPath,
    handleSetAuthorizationMode: (authorizationMode) =>
      setComposerSessionAuthorizationMode({
        activeSessionId,
        authorizationMode,
        setSessionAuthorizationMode,
        showToast,
      }),
  })

  const sections: ChatPanelSections = {
    transcript: { ...transcript, ...askOtherModels.transcript },
    composer,
    agentInteractions,
    agentCustomMessages,
    agentInteractionEvents,
    extensionRegistry,
    extensionProjectPaths,
    ...askOtherModels.section,
    onRespondAgentInteraction: respondAgentInteraction,
    diff: buildDiffSection({
      activeSession,
      projectPath,
      sessionId: activeSessionId,
      onSendMessage: handleSendText,
    }),
  }
  return sections
}

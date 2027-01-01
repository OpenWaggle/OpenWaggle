import { SessionId } from '@shared/types/brand'
import { useNavigate } from '@tanstack/react-router'
import { useChat } from '@/features/chat/hooks'
import { prefetchSession, sessionModelActionableAfterReload } from '@/features/chat/lib'
import { useComposerProjectPathFrom } from '@/features/chat/state'
import { useProjectCloneStore } from '@/features/repository-clone/state'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { copySessionLink } from '@/features/sessions/commands'
import { useProject, useSessions, useViewedSessionId } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { useTerminalCommands } from '@/features/terminal'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { useUIStore } from '@/shell/ui-store'
import type { CoreCommandActions } from '../lib/global-command-core-items'

export function useGlobalCommandActions() {
  const navigate = useNavigate()
  const { projectPath: savedProjectPath, selectFolder, setProjectPath } = useProject()
  // What is open decides Chat or project: the chat route clears the saved project for a Chat in
  // the background, so it can still name the project the person left (ADR 0076).
  const projectPath = useComposerProjectPathFrom(savedProjectPath)
  const { refreshSessionWorkspace } = useSessions()
  const {
    sessions,
    activeSession,
    activeSessionId,
    setActiveSession,
    startDraftSession,
    refreshSession,
  } = useChat()
  const close = useUIStore((state) => state.closeCommandSurface)
  const openCommandSurface = useUIStore((state) => state.openCommandSurface)
  const requestChatCommand = useUIStore((state) => state.requestChatCommand)
  const setLastRightSidebarPanel = useUIStore((state) => state.setLastRightSidebarPanel)
  const openFeedbackModal = useUIStore((state) => state.openFeedbackModal)
  const openNewSessionModal = useUIStore((state) => state.openNewSessionModal)
  const openCloneRepositoryModal = useProjectCloneStore((state) => state.openDialog)
  const toggleSidebar = useUIStore((state) => state.toggleSidebar)
  const {
    toggleTerminal,
    newTerminal,
    newSideTerminal,
    splitTerminal,
    splitTerminalVertical,
    toggleSidePanelMaximized,
    closeActiveTerminal,
  } = useTerminalCommands()
  const showToast = useUIStore((state) => state.showToast)
  const toggleSessionSummaryPanel = useSessionSummaryUIStore((state) => state.togglePanel)
  const settings = usePreferencesStore((state) => state.settings)
  const sessionModel = activeSession?.executionModel
  const sessionId = activeSessionId ? String(activeSessionId) : null
  const viewedSessionId = useViewedSessionId()

  function finish(action: () => void) {
    close()
    action()
  }

  function routeToSession(id: string) {
    const session = sessions.find((candidate) => String(candidate.id) === id)
    if (session) setActiveSession(session.id)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: id } })
  }

  function prefetchSessionById(id: string, path: string | null) {
    prefetchSession({ sessionId: SessionId(id), projectPath: path })
  }

  function newSession(path: string | null) {
    startDraftSession(path)
    void navigate({ to: '/' })
  }

  async function selectProject(mode: 'new' | 'open') {
    close()
    // The palette fires this action with `void`, so a transient IPC failure in either await
    // would otherwise float as an unhandled renderer rejection (Sentry issue OPENWAGGLE-6).
    // The Session is not started, so the failure is shown and the next attempt retries it.
    const selected = await selectFolder().catch((error: unknown) => {
      showToast(ipcErrorMessage(error), 'error')
      return null
    })
    if (!selected) return
    try {
      await setProjectPath(selected)
    } catch (error) {
      showToast(ipcErrorMessage(error), 'error')
      return
    }
    const recent = sessions
      .filter((session) => session.projectPath === selected)
      .sort((left, right) => right.updatedAt - left.updatedAt)[0]
    if (mode === 'open' && recent) {
      routeToSession(String(recent.id))
      return
    }
    newSession(selected)
  }

  function openBuiltInPanel(panel: 'diff' | 'session-tree') {
    useRightSidebarCoordinator.getState().claimRoute(panel)
    setLastRightSidebarPanel(panel)
    if (sessionId) {
      void navigate({
        to: '/sessions/$sessionId',
        params: { sessionId },
        search: (previous) => ({
          ...previous,
          diff: undefined,
          panel,
          filePath: undefined,
          fileLine: undefined,
        }),
      })
      return
    }
    void navigate({ to: '/', search: { panel, diff: undefined } })
  }

  function requestSessionCommand(command: 'clone-session' | 'fork-session') {
    if (!sessionId) {
      showToast('Open a session first.', 'error')
      return
    }
    requestChatCommand(command)
    routeToSession(sessionId)
  }

  function toggleSessionSummary() {
    if (!sessionId) {
      showToast('Open a session with at least one message first.', 'error')
      return
    }
    const panel = useSessionSummaryUIStore.getState().panels[sessionId]
    if (!panel?.available) {
      showToast('Send the first message before opening Session Summary.', 'error')
      return
    }
    toggleSessionSummaryPanel(sessionId)
  }

  async function compactSession() {
    if (!activeSessionId) {
      showToast('Open a session first.', 'error')
      return
    }
    const model = await sessionModelActionableAfterReload(activeSessionId, sessionModel)
    if (!model) {
      showToast('Select a model before compacting.', 'error')
      return
    }
    try {
      const outcome = await api.compactSession(activeSessionId, model)
      if (outcome.status !== 'compacted') {
        showToast(outcome.message)
        return
      }
      await Promise.all([refreshSession(activeSessionId), refreshSessionWorkspace(activeSessionId)])
      showToast('Session compacted.', 'success')
    } catch (error) {
      showToast(ipcErrorMessage(error), 'error')
    }
  }

  function navigateTo(target: Parameters<CoreCommandActions['navigateTo']>[0]) {
    if (target === 'settings') {
      void navigate({ to: '/settings' })
      return
    }
    void navigate({ to: '/pages/$page', params: { page: target } })
  }

  const actions: CoreCommandActions = {
    compactSession,
    copySessionLink,
    finish,
    navigateTo,
    newSession,
    openBuiltInPanel,
    openCommandSurface,
    openFeedbackModal,
    openNewSessionModal,
    openCloneRepositoryModal,
    requestSessionCommand,
    routeToSession,
    prefetchSession: prefetchSessionById,
    selectProject,
    setProjectPath,
    toggleSidebar,
    toggleSessionSummary,
    toggleTerminal,
    newTerminal,
    newSideTerminal,
    splitTerminal,
    splitTerminalVertical,
    toggleSidePanelMaximized,
    closeActiveTerminal,
  }
  return { actions, close, projectPath, sessionId, sessions, settings, viewedSessionId }
}

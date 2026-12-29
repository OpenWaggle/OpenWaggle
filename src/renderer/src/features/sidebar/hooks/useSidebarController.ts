import type { RepositoryPath, SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { sessionSelectionAllowed, useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { usePopOutSession } from '@/features/session-pop-out'
import {
  useSessionRemovalStore,
  useSessionStore,
  withoutRemovedSessions,
} from '@/features/sessions/state'
import { resolvePinnedDropNeighbours } from '../lib/pinned-sessions'
import { visibleSectionSessionIds } from '../lib/visible-section'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { createSidebarBranchActions } from './sidebar-branch-actions'
import type { SidebarProjectActionDeps } from './sidebar-project-actions'
import { createSidebarSessionActions } from './sidebar-session-actions'
import { useRegisterSidebarSessionActions } from './useRegisterSidebarSessionActions'
import { useSidebarState } from './useSidebarState'

/** Project mutations load on first use in `sidebar-deferred` instead of the initial sidebar chunk. */
const loadSidebarProjectActions = () => import('./sidebar-project-actions')

function createDeferredProjectActions(deps: SidebarProjectActionDeps) {
  return {
    archiveSessions: (path: string, projectSessions: readonly SessionSummary[]) => {
      void loadSidebarProjectActions().then(({ createSidebarProjectActions }) =>
        createSidebarProjectActions(deps).archiveSessions(path, projectSessions),
      )
    },
    openProject: async () => {
      const { createSidebarProjectActions } = await loadSidebarProjectActions()
      await createSidebarProjectActions(deps).openProject()
    },
    openInFinder: (path: string) => {
      void loadSidebarProjectActions().then(({ createSidebarProjectActions }) =>
        createSidebarProjectActions(deps).openInFinder(path),
      )
    },
    remove: (path: string) => {
      void loadSidebarProjectActions().then(({ createSidebarProjectActions }) =>
        createSidebarProjectActions(deps).remove(path),
      )
    },
    rename: (path: string, name: string) => {
      void loadSidebarProjectActions().then(({ createSidebarProjectActions }) =>
        createSidebarProjectActions(deps).rename(path, name),
      )
    },
    selectProjectPath: async (path: string) => {
      const { createSidebarProjectActions } = await loadSidebarProjectActions()
      await createSidebarProjectActions(deps).selectProjectPath(path)
    },
  }
}

function createDomainActions(
  state: ReturnType<typeof useSidebarState>,
  clearTransientDraftContext: () => void,
  refreshGit: (path: RepositoryPath | null) => void,
  refreshAfterSessionMutation: (sessionId: SessionId) => Promise<void>,
  queryClient: QueryClient,
) {
  const session = createSidebarSessionActions({
    activeSessionId: state.activeSessionId,
    removalNavigation: {
      getActiveSessionId: () => useChatStore.getState().activeSessionId,
      getVisibleSessionIds: (id: SessionId) => visibleSectionSessionIds(state, id),
      // A Session this window may not show, as one popped out, is no neighbour to land on.
      isSessionListed: (id: SessionId) =>
        sessionSelectionAllowed(id) &&
        withoutRemovedSessions(
          useSessionStore.getState().sessions,
          useSessionRemovalStore.getState().removals,
        ).some((session) => String(session.id) === String(id) && !session.archived),
      selectSession: (id: SessionId) => {
        clearTransientDraftContext()
        useChatStore.getState().setActiveSession(id)
        void state.navigate({ to: '/sessions/$sessionId', params: { sessionId: String(id) } })
      },
      clearActiveSession: () => useChatStore.getState().setActiveSession(null),
      isOnSidebarPage: state.isOnSidebarPage,
    },
    clearTransientDraftContext,
    deleteSession: state.chat.deleteSession,
    loadChatSessions: state.chat.loadSessions,
    loadSessionTrees: state.sessions.loadSessions,
    matchingActiveSessionTree: state.matchingActiveSessionTree,
    matchingActiveWorkspace: state.matchingActiveWorkspace,
    navigate: state.navigate,
    projectPath: state.project.projectPath,
    queryClient,
    refreshSessionWorkspace: state.sessions.refreshSessionWorkspace,
    selectedModel: state.preferences.selectedModel,
    showToast: state.showToast,
    showPersistentToast: state.showPersistentToast,
    showActionToast: state.showActionToast,
    togglePin: (sessionId: SessionId) => {
      const store = usePinnedSessionsStore.getState()
      const isPinned = store.pins.some((pin) => String(pin.sessionId) === String(sessionId))
      void (isPinned ? store.unpinSession(sessionId) : store.pinSession(sessionId))
    },
  })
  const branch = createSidebarBranchActions({
    activeBranchId: state.activeBranchId,
    activeSessionId: state.activeSessionId,
    archiveSession: session.archive,
    clearDraftBranchForSession: state.sessions.clearDraftBranchForSession,
    navigate: state.navigate,
    refreshAfterSessionMutation,
    refreshSessionWorkspace: state.sessions.refreshSessionWorkspace,
    defaultModel: state.preferences.defaultModel,
    sessions: state.sessions.sessions,
    showToast: state.showToast,
    isOnSidebarPage: state.isOnSidebarPage,
  })
  const project = createDeferredProjectActions({
    activeSessionId: state.activeSessionId ? String(state.activeSessionId) : null,
    clearTransientDraftContext,
    displayProjectName: state.displayProjectName,
    expandProject: (path) => {
      state.revealProject(path)
    },
    loadChatSessions: state.chat.loadSessions,
    loadSessionTrees: state.sessions.loadSessions,
    navigate: state.navigate,
    projectPath: state.openProjectPath,
    queryClient,
    refreshGit,
    removeProjectReferences: state.preferences.removeProjectReferences,
    selectFolder: state.project.selectFolder,
    setProjectDisplayName: state.preferences.setProjectDisplayName,
    setProjectPath: state.project.setProjectPath,
    showToast: state.showToast,
    showPersistentToast: state.showPersistentToast,
    startDraftSession: state.chat.startDraftSession,
    clearActiveSession: () => useChatStore.getState().setActiveSession(null),
    getActiveSessionId: () => {
      const active = useChatStore.getState().activeSessionId
      return active === null ? null : String(active)
    },
    isOnSidebarPage: state.isOnSidebarPage,
  })

  return { branch, project, session }
}

function buildControllerOutput(
  state: ReturnType<typeof useSidebarState>,
  actions: ReturnType<typeof createDomainActions> & {
    readonly session: { readonly popOut: (id: SessionId) => void }
  },
  clearTransientDraftContext: () => void,
) {
  return {
    ...state,
    draftBranch: state.sessions.draftBranch,
    draftSessionProjectPath: state.chat.draftSession?.projectPath ?? null,
    /** A new Chat is open: a draft with no project (ADR 0076). */
    draftChat: state.chat.draftSession?.projectPath === null,
    handleArchiveBranch: actions.branch.archive,
    handleArchiveProjectSessions: actions.project.archiveSessions,
    handleArchiveSession: actions.session.archive,
    handleCloneSession: actions.session.clone,
    handleDeleteSession: actions.session.delete,
    handleNewSession: () => {
      clearTransientDraftContext()
      // In the open project; with a Chat open there is none, so it starts a Chat.
      state.chat.startDraftSession(state.openProjectPath)
      void state.navigate({ to: '/' })
    },
    handleNewChat: () => {
      clearTransientDraftContext()
      state.chat.startDraftSession(null)
      void state.navigate({ to: '/' })
    },
    handleOpenProject: actions.project.openProject,
    handleOpenProjectInFinder: actions.project.openInFinder,
    handleOpenSettings: () => {
      void state.navigate({ to: '/settings' })
    },
    handleRemoveProject: actions.project.remove,
    handleRenameBranch: actions.branch.rename,
    handleRenameProject: actions.project.rename,
    handleSelectBranch: actions.branch.select,
    handleSelectProjectPath: actions.project.selectProjectPath,
    handleSelectSession: actions.session.select,
    handleToggleBranches: actions.branch.toggle,
    handleTogglePinnedSession: actions.session.togglePin,
    handlePopOutSession: actions.session.popOut,
    handleToggleProjectCollapsed: (path: string) => {
      state.toggleProjectExpanded(path)
    },
    /**
     * Commit a Pinned section drag. Neighbours are resolved from the rendered rows, so a
     * drop expresses "between these two" rather than an index the main process would have
     * to reinterpret.
     */
    handleReorderPinnedSession: (sessionId: SessionId, targetIndex: number) => {
      const neighbours = resolvePinnedDropNeighbours(
        state.pinnedRows,
        String(sessionId),
        targetIndex,
      )
      void usePinnedSessionsStore.getState().movePin(sessionId, neighbours)
    },
    projectPath: state.openProjectPath,
  }
}

export function useSidebarController() {
  const state = useSidebarState()
  const queryClient = useQueryClient()
  const loadPins = usePinnedSessionsStore((s) => s.loadPins)
  const popOut = usePopOutSession()

  useEffect(() => {
    void loadPins()
  }, [loadPins])

  function refreshGit(path: RepositoryPath | null) {
    // A project switch: branches are repository-level, and with no session context the
    // working tree is the checkout itself. resolveSessionWorkingDir stays the sole
    // WorkingPath producer rather than coercing the repository path directly.
    void Promise.all([
      state.git.refreshStatus(resolveSessionWorkingDir(null, path)),
      state.git.refreshBranches(path),
    ])
  }

  function clearTransientDraftContext() {
    useBranchSummaryStore.getState().clearPrompt()
    if (state.sessions.draftBranch) {
      state.sessions.clearDraftBranchForSession(state.sessions.draftBranch.sessionId)
    }
  }

  async function refreshAfterSessionMutation(sessionId: SessionId) {
    await state.sessions.loadSessions()
    await state.sessions.refreshSessionTree(sessionId)
  }

  const domainActions = createDomainActions(
    state,
    clearTransientDraftContext,
    refreshGit,
    refreshAfterSessionMutation,
    queryClient,
  )
  // The header button's path, so a Session is handed over once however it pops out.
  const actions = {
    ...domainActions,
    session: { ...domainActions.session, popOut: (id: SessionId) => void popOut(id) },
  }
  // Hive panel rows reuse these exact handlers (ADR 0051); registration is a side effect of the
  // Sidebar owning the domain actions, so the registry never creates a second source of truth.
  useRegisterSidebarSessionActions(actions.session)
  return buildControllerOutput(state, actions, clearTransientDraftContext)
}

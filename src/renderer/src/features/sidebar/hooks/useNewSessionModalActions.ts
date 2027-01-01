import type { RepositoryPath } from '@shared/types/brand'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useChat } from '@/features/chat/hooks'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git/state'
import { useOpenProjectPath, useProject, useSessions } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { useUIStore } from '@/shell/ui-store'
import { errorMessage } from './sidebar-action-utils'
import { createSidebarProjectActions } from './sidebar-project-actions'
import { activeViewFromPathname } from './sidebar-view'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * Actions for `NewSessionModal`: starting a Chat, opening a draft in a chosen project, adding
 * a new project folder, starring a project as a favorite, and managing any known project inline via
 * the shared project actions.
 */
export function useNewSessionModalActions(onClose: () => void) {
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const project = useProject()
  const openProjectPath = useOpenProjectPath()
  const chat = useChat()
  const sessions = useSessions()
  const showToast = useUIStore((state) => state.showToast)
  const showPersistentToast = useUIStore((state) => state.showPersistentToast)
  const projectDisplayNames = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const setProjectDisplayName = usePreferencesStore((state) => state.setProjectDisplayName)
  const removeProjectReferences = usePreferencesStore((state) => state.removeProjectReferences)
  const toggleFavoriteProject = usePreferencesStore((state) => state.toggleFavoriteProject)
  const revealProject = useSidebarViewStore((state) => state.revealProject)

  function clearTransientDraftContext() {
    useBranchSummaryStore.getState().clearPrompt()
    if (sessions.draftBranch) {
      sessions.clearDraftBranchForSession(sessions.draftBranch.sessionId)
    }
  }

  function refreshGit(path: RepositoryPath | null) {
    const git = useGitStore.getState()
    void Promise.all([
      git.refreshStatus(resolveSessionWorkingDir(null, path)),
      git.refreshBranches(path),
    ])
  }

  const projectActions = createSidebarProjectActions({
    activeSessionId: chat.activeSessionId ? String(chat.activeSessionId) : null,
    clearTransientDraftContext,
    displayProjectName: (path) => projectDisplayNames[path]?.trim() || projectName(path),
    expandProject: revealProject,
    loadChatSessions: chat.loadSessions,
    loadSessionTrees: sessions.loadSessions,
    navigate,
    projectPath: openProjectPath,
    queryClient,
    refreshGit,
    removeProjectReferences,
    selectFolder: project.selectFolder,
    setProjectDisplayName,
    setProjectPath: project.setProjectPath,
    showToast,
    showPersistentToast,
    startDraftSession: chat.startDraftSession,
    clearActiveSession: () => useChatStore.getState().setActiveSession(null),
    getActiveSessionId: () => {
      const active = useChatStore.getState().activeSessionId
      return active === null ? null : String(active)
    },
    isOnSidebarPage: () => activeViewFromPathname(router.state.location.pathname) === 'page',
  })

  function startChat() {
    clearTransientDraftContext()
    chat.startDraftSession(null)
    onClose()
    void navigate({ to: '/' })
  }

  async function selectProject(path: string) {
    onClose()
    await projectActions.selectProjectPath(path)
  }

  async function addProject() {
    onClose()
    await projectActions.openProject()
  }

  function toggleFavorite(path: string) {
    toggleFavoriteProject(path).catch((error: unknown) => {
      showToast(`Failed to update favorite projects: ${errorMessage(error)}`)
    })
  }

  return {
    startChat,
    toggleFavorite,
    selectProject,
    addProject,
    openInFinder: projectActions.openInFinder,
    rename: projectActions.rename,
    remove: projectActions.remove,
  }
}

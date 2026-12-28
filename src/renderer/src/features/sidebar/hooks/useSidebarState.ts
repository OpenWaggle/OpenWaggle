import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useChat } from '@/features/chat/hooks'
import { useGit } from '@/features/git/hooks'
import { useParallelWaggleGroups } from '@/features/parallel-waggle'
import { useOpenProjectPath, useProject } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { useUIStore } from '@/shell/ui-store'
import { useFullscreen } from '@/shell/useFullscreen'
import { buildPinnedSessionRows, type PinnedSessionRow } from '../lib/pinned-sessions'
import { buildSidebarProjectGroups, type SidebarProjectGroups } from '../lib/sidebar-project-groups'
import { hiveHomeQueenId, workerAttentionByQueen } from '../lib/worker-attention'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { isProjectExpanded, useSidebarViewStore } from '../state/sidebar-view-store'
import { activeViewFromPathname } from './sidebar-view'
import { useSidebarRowStates } from './useSidebarRowStates'
import { useSidebarSearch } from './useSidebarSearch'
import { useSidebarSessions } from './useSidebarSessions'

type SidebarSessionsState = ReturnType<typeof useSidebarSessions>

function getMatchingActiveSessionTree(
  activeSessionId: SessionId | null,
  sessions: SidebarSessionsState,
) {
  if (!activeSessionId) return null
  const tree = sessions.activeSessionTree
  return tree?.session.id === activeSessionId ? tree : null
}

function getMatchingActiveWorkspace(
  activeSessionId: SessionId | null,
  sessions: SidebarSessionsState,
) {
  if (!activeSessionId) return null
  const workspace = sessions.activeWorkspace
  return workspace?.tree.session.id === activeSessionId ? workspace : null
}

function resolveActiveSessionState(
  activeChatSessionId: ReturnType<typeof useChat>['activeSessionId'],
  sessions: ReturnType<typeof useSidebarSessions>,
) {
  const activeSessionId = activeChatSessionId ? SessionId(String(activeChatSessionId)) : null
  const matchingActiveSessionTree = getMatchingActiveSessionTree(activeSessionId, sessions)
  const matchingActiveWorkspace = getMatchingActiveWorkspace(activeSessionId, sessions)
  const activeBranchId =
    matchingActiveWorkspace?.activeBranchId ?? matchingActiveSessionTree?.session.lastActiveBranchId

  return { activeBranchId, activeSessionId, matchingActiveSessionTree, matchingActiveWorkspace }
}

/**
 * Every Session the sidebar represents: unpinned project and Chat rows, Parallel Waggle member
 * Sessions (matching `SidebarProjectList`'s roll-ups), and Pinned rows, deduplicated by id so a
 * pinned Parallel Waggle member is never counted twice. Unpinned Workers are excluded (ADR 0051).
 */
function collectListedSessions(
  sessionGroups: SidebarProjectGroups,
  pinnedRows: readonly PinnedSessionRow[],
) {
  const byId = new Map<string, SessionSummary>()
  for (const group of sessionGroups.projects) {
    for (const session of group.sessions) byId.set(String(session.id), session)
    for (const session of group.parallelWaggleMemberSessions) byId.set(String(session.id), session)
  }
  for (const session of sessionGroups.chats) byId.set(String(session.id), session)
  for (const session of sessionGroups.chatParallelWaggleMemberSessions) {
    byId.set(String(session.id), session)
  }
  for (const row of pinnedRows) byId.set(String(row.session.id), row.session)
  return [...byId.values()]
}

export function useSidebarState() {
  const sidebarOpen = useUIStore((s) => s.sidebarOpen)
  const showToast = useUIStore((s) => s.showToast)
  const showPersistentToast = useUIStore((s) => s.showPersistentToast)
  const showActionToast = useUIStore((s) => s.showActionToast)
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // An archive or a delete settles after the reader may have gone to a page or come back from
  // one, so what it does then is decided from where they are then, not where the menu was drawn.
  const pathnameRef = useRef(pathname)
  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])
  const project = useProject()
  // None while a Chat is open, whatever the saved project still names (ADR 0076).
  const openProjectPath = useOpenProjectPath()
  const recentProjects = usePreferencesStore((s) => s.settings.recentProjects)
  const projectDisplayNames = usePreferencesStore((s) => s.settings.projectDisplayNames)
  const defaultModel = usePreferencesStore((s) => s.settings.selectedModel)
  const setProjectDisplayName = usePreferencesStore((s) => s.setProjectDisplayName)
  const removeProjectReferences = usePreferencesStore((s) => s.removeProjectReferences)
  const chat = useChat()
  const selectedModel = chat.activeSession?.executionModel
  const sessions = useSidebarSessions()
  const { groups: parallelWaggleGroups } = useParallelWaggleGroups()
  const git = useGit()
  const isFullscreen = useFullscreen()
  // Sort mode and project expansion persist across launches, so a collapsed tree stays
  // collapsed. See sidebar-filter-store for why the search and its chip deliberately do not.
  const sortMode = useSidebarViewStore((s) => s.sessionSortMode)
  const setSortMode = useSidebarViewStore((s) => s.setSessionSortMode)
  const projectExpandedByPath = useSidebarViewStore((s) => s.projectExpandedByPath)
  const revealProject = useSidebarViewStore((s) => s.revealProject)
  const toggleProjectExpanded = useSidebarViewStore((s) => s.toggleProjectExpanded)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [pinnedSortMenuOpen, setPinnedSortMenuOpen] = useState(false)
  const pins = usePinnedSessionsStore((s) => s.pins)
  const pinnedSortMode = usePinnedSessionsStore((s) => s.sortMode)
  const setPinnedSortMode = usePinnedSessionsStore((s) => s.setSortMode)

  const activeSession = resolveActiveSessionState(chat.activeSessionId, sessions)

  const rowStates = useSidebarRowStates(sessions.sessions)

  // A Pinned shortcut is positional over the whole section, which no search narrows (ADR 0093).
  const pinnedRows = buildPinnedSessionRows({
    pins,
    sessions: sessions.sessions,
    sortMode: pinnedSortMode,
  })

  function displayProjectName(path: string) {
    return projectDisplayNames[path]?.trim() || projectName(path)
  }

  /*
   * Workers live in the Hive panel (ADR 0051): an unpinned Worker is hidden from its project
   * group and from Chats. Sidebar search lists a matching one, naming its parent.
   */
  const sessionGroups = buildSidebarProjectGroups({
    sessions: sessions.sessions,
    currentProjectPath: project.projectPath,
    recentProjects,
    sortMode,
    pinnedSessionIds: pinnedRows.map((row) => String(row.session.id)),
    excludeUnpinnedWorkers: true,
    projectLabel: displayProjectName,
    parallelWaggleGroups,
  })
  const listedSessions = collectListedSessions(sessionGroups, pinnedRows)
  const chipCounts = rowStates.rollUpFor(listedSessions)
  const search = useSidebarSearch({
    loadedSessions: sessions.sessions,
    listedSessions,
    stateOf: rowStates.stateOf,
    recentProjects,
    projectDisplayNames,
  })
  // A Queen's second line reports hidden Workers that need the user (ADR 0051).
  const workerAttention = useMemo(
    () =>
      workerAttentionByQueen(sessions.sessions, new Set(pins.map((pin) => String(pin.sessionId)))),
    [sessions.sessions, pins],
  )

  /*
   * The Queen of the Hive the open Worker belongs to (ADR 0051). Her row keeps a secondary
   * highlight while one of her Workers is displayed, so the Hive's context stays visible; the
   * open Worker itself keeps aria-current.
   */
  const activeHiveRootId = useMemo(() => {
    const id = activeSession.activeSessionId
    if (id === null) return null
    // The catalog lists no Worker (ADR 0051, amended 2026-12-22): the open one's tree names it.
    return hiveHomeQueenId(
      sessions.sessions.find((session) => String(session.id) === String(id)) ??
        activeSession.matchingActiveSessionTree?.session,
    )
  }, [activeSession.activeSessionId, activeSession.matchingActiveSessionTree, sessions.sessions])

  return {
    activeBranchId: activeSession.activeBranchId,
    activeSessionId: activeSession.activeSessionId,
    activeHiveRootId,
    activeView: activeViewFromPathname(pathname),
    /** A Sidebar page is open now; read when an action settles, never from a render. */
    isOnSidebarPage: () => activeViewFromPathname(pathnameRef.current) === 'page',
    chat,
    chipCounts,
    displayProjectName,
    listedSessions,
    projectRollUp: rowStates.rollUpFor,
    stateOf: rowStates.stateOf,
    search,
    git,
    isFullscreen,
    isProjectCollapsed: (path: string) => !isProjectExpanded(projectExpandedByPath, path),
    matchingActiveSessionTree: activeSession.matchingActiveSessionTree,
    matchingActiveWorkspace: activeSession.matchingActiveWorkspace,
    loadMoreSessions: () => {
      void sessions.loadMoreSessions()
    },
    hasMoreSessions: sessions.sessionsNextCursor !== null,
    navigate,
    pinnedRows,
    pinnedSortMenuOpen,
    pinnedSortMode,
    preferences: { removeProjectReferences, selectedModel, defaultModel, setProjectDisplayName },
    project,
    openProjectPath,
    projectExpandedByPath,
    sessionGroups,
    sessions,
    workerAttentionByQueen: workerAttention,
    setPinnedSortMenuOpen,
    setPinnedSortMode,
    revealProject,
    setSortMenuOpen,
    setSortMode,
    showToast,
    showPersistentToast,
    showActionToast,
    sidebarOpen,
    sortMenuOpen,
    sortMode,
    toggleProjectExpanded,
  }
}

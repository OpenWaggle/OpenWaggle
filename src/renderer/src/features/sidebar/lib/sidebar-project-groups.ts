import { isChatSession } from '@shared/domain/chat-session'
import type { SessionSummary } from '@shared/types/session'
import { projectName } from '@/shared/lib/format'
import {
  compareSessionsForSort,
  orderSidebarProjectPaths,
  type SidebarSessionSortMode,
} from './sidebar-sort'

const EMPTY_UPDATED_AT = 0
const EMPTY_CREATED_AT = 0

export interface SidebarProjectGroup {
  readonly projectPath: string
  readonly sessions: readonly SessionSummary[]
  readonly firstSessionCreatedAt: number
  readonly latestUpdatedAt: number
  /**
   * How many of this project's sessions are Pinned and therefore rendered in the
   * Pinned section instead of here. Drives the group's empty-state hint when every
   * session it has is pinned away (issue #97).
   */
  readonly hoistedPinnedCount: number
  /**
   * Every session this project owns, whatever the sidebar is currently showing.
   *
   * `sessions` is what the tree renders: pinned rows hoisted into the Pinned section and hidden
   * Workers left to the Hive panel. A project-wide action must not act on that subset. Archiving
   * from the project menu offered to archive only the visible ones, and a project whose sessions
   * were all pinned reported nothing to archive at all.
   */
  readonly allSessions: readonly SessionSummary[]
}

export interface SidebarProjectGroups {
  readonly projects: readonly SidebarProjectGroup[]
  /** Chats, which belong to no project (ADR 0076), unpinned and in the sort order. */
  readonly chats: readonly SessionSummary[]
}

interface BuildSidebarProjectGroupsInput {
  readonly sessions: readonly SessionSummary[]
  readonly currentProjectPath: string | null
  readonly recentProjects: readonly string[]
  readonly sortMode: SidebarSessionSortMode
  /**
   * Sessions rendered in the Pinned section, hoisted out of their project group so no
   * session is listed twice. Project ordering is unaffected: a group keeps its
   * created/updated metrics from all of its sessions, so pinning never reorders projects.
   */
  readonly pinnedSessionIds?: readonly string[]
  /**
   * The whole session list, used only to populate `allSessions`. Defaults to `sessions`, which is
   * what the sidebar passes now that no search narrows the sections (ADR 0093).
   */
  readonly allSessions?: readonly SessionSummary[]
  /**
   * Hide unpinned Worker Sessions from their project group (ADR 0051).
   *
   * Workers live in the Hive panel; the sections list Queens and independent sessions. Sidebar
   * search lists a matching Worker in its own list, and pinned Workers are hoisted by
   * `pinnedSessionIds` before this rule applies. Off by default so existing callers and tests
   * keep listing every session.
   */
  readonly excludeUnpinnedWorkers?: boolean
  /**
   * The name the sidebar shows for a project, a rename included. The name sort orders projects by
   * it, so the list reads A->Z as displayed. Defaults to the folder name.
   */
  readonly projectLabel?: (projectPath: string) => string
}

function normalizedProjectPath(path: string | null) {
  const trimmed = path?.trim()
  return trimmed ? trimmed : null
}

function sortSessions(sessions: readonly SessionSummary[], sortMode: SidebarSessionSortMode) {
  return [...sessions].sort(compareSessionsForSort(sortMode))
}

function latestUpdatedAt(sessions: readonly SessionSummary[]) {
  return sessions.reduce((latest, session) => Math.max(latest, session.updatedAt), EMPTY_UPDATED_AT)
}

function firstSessionCreatedAt(sessions: readonly SessionSummary[]) {
  if (sessions.length === 0) {
    return EMPTY_CREATED_AT
  }
  return sessions.reduce(
    (earliest, session) => Math.min(earliest, session.createdAt),
    Number.MAX_SAFE_INTEGER,
  )
}

function addUniqueProjectPath(paths: string[], path: string | null) {
  const normalized = normalizedProjectPath(path)
  if (!normalized || paths.includes(normalized)) {
    return false
  }
  paths.push(normalized)
  return true
}

/**
 * Whether a Session is a Worker the sidebar leaves to the Hive panel. The window holds one only
 * when something read it by id, since the catalog page lists none (ADR 0051, amended 2026-12-22),
 * so a hidden Worker neither orders nor dates its project.
 */
function hiddenWorkerRule(excludeUnpinnedWorkers: boolean, pinned: ReadonlySet<string>) {
  return (session: SessionSummary) =>
    excludeUnpinnedWorkers && session.lineage?.role === 'worker' && !pinned.has(String(session.id))
}

/** Sessions by normalised project path; a Session in no project is left out. */
function groupByProject(sessions: readonly SessionSummary[]) {
  const sessionsByProject = new Map<string, SessionSummary[]>()
  for (const session of sessions) {
    const projectPath = normalizedProjectPath(session.projectPath)
    if (!projectPath) continue
    const projectSessions = sessionsByProject.get(projectPath) ?? []
    projectSessions.push(session)
    sessionsByProject.set(projectPath, projectSessions)
  }
  return sessionsByProject
}

export function buildSidebarProjectGroups({
  sessions,
  currentProjectPath,
  recentProjects,
  sortMode,
  pinnedSessionIds = [],
  allSessions,
  excludeUnpinnedWorkers = false,
  projectLabel = projectName,
}: BuildSidebarProjectGroupsInput) {
  const pinned = new Set(pinnedSessionIds.map(String))
  const hiddenWorker = hiddenWorkerRule(excludeUnpinnedWorkers, pinned)
  const sessionsByProject = groupByProject(sessions.filter((session) => !hiddenWorker(session)))

  const sessionlessProjectPaths: string[] = []
  for (const projectPath of recentProjects) {
    if (!sessionsByProject.has(projectPath)) {
      addUniqueProjectPath(sessionlessProjectPaths, projectPath)
    }
  }
  const normalizedCurrentProjectPath = normalizedProjectPath(currentProjectPath)
  if (normalizedCurrentProjectPath && !sessionsByProject.has(normalizedCurrentProjectPath)) {
    addUniqueProjectPath(sessionlessProjectPaths, normalizedCurrentProjectPath)
  }

  // The sort orders the projects as well as the sessions inside them (#516).
  const projectPaths = orderSidebarProjectPaths({
    sessionProjectPaths: [...sessionsByProject.keys()],
    sessionlessProjectPaths,
    mode: sortMode,
    projectLabel,
    firstSessionCreatedAt: (projectPath) =>
      firstSessionCreatedAt(sessionsByProject.get(projectPath) ?? []),
  })
  // Keyed by the same normalisation the visible grouping uses, so a project resolves identically.
  const allByProject = new Map<string, SessionSummary[]>()
  for (const session of allSessions ?? sessions) {
    const key = normalizedProjectPath(session.projectPath)
    if (key === null) continue
    const bucket = allByProject.get(key)
    if (bucket === undefined) allByProject.set(key, [session])
    else bucket.push(session)
  }

  // Pinned Chats are hoisted, and Workers left to the Hive panel, as in a project group.
  const listed = (session: SessionSummary) =>
    !pinned.has(String(session.id)) && !hiddenWorker(session)

  return {
    chats: sortSessions(sessions.filter(isChatSession).filter(listed), sortMode),
    projects: projectPaths.map((projectPath) => {
      const projectSessions = sessionsByProject.get(projectPath) ?? []
      const unpinnedSessions = projectSessions.filter(listed)
      return {
        projectPath,
        sessions: sortSessions(unpinnedSessions, sortMode),
        firstSessionCreatedAt: firstSessionCreatedAt(projectSessions),
        latestUpdatedAt: latestUpdatedAt(projectSessions),
        // Only Pinned rows are "pinned above"; hidden Workers live in the Hive panel instead.
        hoistedPinnedCount: projectSessions.filter((session) => pinned.has(String(session.id)))
          .length,
        allSessions: sortSessions(allByProject.get(projectPath) ?? projectSessions, sortMode),
      }
    }),
  }
}

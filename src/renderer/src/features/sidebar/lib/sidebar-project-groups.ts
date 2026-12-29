import { isChatSession } from '@shared/domain/chat-session'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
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
  /**
   * This project's Parallel Waggle groups (ADR 0100), in the sort order. A group is one collapsed
   * row; its members are not listed in `sessions`, so none appears twice.
   */
  readonly parallelWaggleGroups: readonly ParallelWaggleGroupSummary[]
  /** The Sessions of those groups, which count in the project's roll-up though no row lists them. */
  readonly parallelWaggleMemberSessions: readonly SessionSummary[]
}

export interface SidebarProjectGroups {
  readonly projects: readonly SidebarProjectGroup[]
  /** Chats, which belong to no project (ADR 0076), unpinned and in the sort order. */
  readonly chats: readonly SessionSummary[]
  /** Parallel Waggle groups of Chats: one row each, in the sort order. */
  readonly chatParallelWaggleGroups: readonly ParallelWaggleGroupSummary[]
  /** The Sessions of those Chat Parallel Waggle groups, counted in the State strip. */
  readonly chatParallelWaggleMemberSessions: readonly SessionSummary[]
}

interface BuildSidebarProjectGroupsInput {
  readonly sessions: readonly SessionSummary[]
  /**
   * The project an open unsent draft targets, if any. A project with no unpinned sessions stays
   * hidden from the sidebar unless it holds this draft, so picking a hidden project or adding a
   * folder shows its Draft row until the person sends or leaves.
   */
  readonly draftProjectPath?: string | null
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
  /**
   * The Parallel Waggle groups the Host publishes. Their members are Sessions with a row of their
   * own in the group, so they are left out of the project and Chat lists; the groups take their
   * place as one row each.
   */
  readonly parallelWaggleGroups?: readonly ParallelWaggleGroupSummary[]
}

function memberSessionIdsOf(groups: readonly ParallelWaggleGroupSummary[]) {
  return new Set(groups.flatMap((group) => group.members.map((member) => String(member.sessionId))))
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
 * Whether a Session is an unpinned Worker that the sidebar leaves to the Hive panel (ADR 0051).
 * Shared with `new-session-projects.ts` so project row counts never drift from the sidebar.
 */
export function isHiddenSidebarWorker(session: SessionSummary, pinned: ReadonlySet<string>) {
  return session.lineage?.role === 'worker' && !pinned.has(String(session.id))
}

function hiddenWorkerRule(excludeUnpinnedWorkers: boolean, pinned: ReadonlySet<string>) {
  return (session: SessionSummary) =>
    excludeUnpinnedWorkers && isHiddenSidebarWorker(session, pinned)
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
  draftProjectPath = null,
  sortMode,
  pinnedSessionIds = [],
  allSessions,
  excludeUnpinnedWorkers = false,
  projectLabel = projectName,
  parallelWaggleGroups = [],
}: BuildSidebarProjectGroupsInput) {
  const pinned = new Set(pinnedSessionIds.map(String))
  const hiddenWorker = hiddenWorkerRule(excludeUnpinnedWorkers, pinned)
  const sessionsByProject = groupByProject(sessions.filter((session) => !hiddenWorker(session)))

  const normalizedDraftProjectPath = normalizedProjectPath(draftProjectPath)
  const sessionlessProjectPaths: string[] = []
  if (normalizedDraftProjectPath && !sessionsByProject.has(normalizedDraftProjectPath)) {
    addUniqueProjectPath(sessionlessProjectPaths, normalizedDraftProjectPath)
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
  const allByProject = groupByProject(allSessions ?? sessions)

  // A group member is listed by its group's row, never as a row of its own.
  const memberIds = memberSessionIdsOf(parallelWaggleGroups)
  const sortGroups = (groups: readonly ParallelWaggleGroupSummary[]) =>
    [...groups].sort(compareSessionsForSort(sortMode))
  // Pinned Chats are hoisted, and Workers left to the Hive panel, as in a project group.
  const listed = (session: SessionSummary) =>
    !memberIds.has(String(session.id)) && !pinned.has(String(session.id)) && !hiddenWorker(session)

  const projects: SidebarProjectGroup[] = []
  for (const projectPath of projectPaths) {
    const projectSessions = sessionsByProject.get(projectPath) ?? []
    const unpinnedSessions = projectSessions.filter(listed)
    const projectParallelWaggleGroups = sortGroups(
      parallelWaggleGroups.filter(
        (group) => normalizedProjectPath(group.projectPath) === projectPath,
      ),
    )
    // Hide projects with no listed rows unless an unsent draft targets them.
    if (
      unpinnedSessions.length === 0 &&
      projectParallelWaggleGroups.length === 0 &&
      projectPath !== normalizedDraftProjectPath
    ) {
      continue
    }
    projects.push({
      projectPath,
      sessions: sortSessions(unpinnedSessions, sortMode),
      firstSessionCreatedAt: firstSessionCreatedAt(projectSessions),
      latestUpdatedAt: latestUpdatedAt(projectSessions),
      // Only Pinned rows are "pinned above"; hidden Workers live in the Hive panel instead.
      hoistedPinnedCount: projectSessions.filter((session) => pinned.has(String(session.id)))
        .length,
      allSessions: sortSessions(allByProject.get(projectPath) ?? projectSessions, sortMode),
      parallelWaggleGroups: projectParallelWaggleGroups,
      parallelWaggleMemberSessions: projectSessions.filter((session) =>
        memberIds.has(String(session.id)),
      ),
    })
  }

  return {
    chats: sortSessions(sessions.filter(isChatSession).filter(listed), sortMode),
    chatParallelWaggleGroups: sortGroups(
      parallelWaggleGroups.filter((group) => normalizedProjectPath(group.projectPath) === null),
    ),
    chatParallelWaggleMemberSessions: sessions
      .filter(isChatSession)
      .filter((session) => !hiddenWorker(session) && memberIds.has(String(session.id))),
    projects,
  }
}

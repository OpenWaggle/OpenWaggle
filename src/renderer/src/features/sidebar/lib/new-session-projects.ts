import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { ProjectUse } from '@shared/types/project-use'
import type { SessionSummary } from '@shared/types/session'
import { projectName } from '@/shared/lib/format'
import { isHiddenSidebarWorker } from './sidebar-project-groups'

export interface NewSessionProjectOption {
  readonly path: string
  readonly label: string
  readonly isCurrent: boolean
  /** Starred: listed in the modal's Favorites group (CONTEXT.md, "Favorite project"). */
  readonly isFavorite: boolean
  /** Unpinned visible rows in the sidebar (Sessions + Parallel Waggle groups). */
  readonly activeCount: number
  /** Pinned Sessions belonging to this project, hoisted into the Pinned section. */
  readonly pinnedCount: number
}

interface BuildNewSessionProjectsInput {
  readonly recentProjects: readonly string[]
  readonly currentProjectPath: string | null
  readonly sessions: readonly SessionSummary[]
  readonly pinnedSessionIds: readonly string[]
  readonly parallelWaggleGroups: readonly ParallelWaggleGroupSummary[]
  readonly projectDisplayNames: Readonly<Record<string, string>>
  readonly favoriteProjects: readonly string[]
  /** **Project use** from the Host; a project it does not list counts as unused. */
  readonly projectUse: readonly ProjectUse[]
}

function normalizePath(path: string | null) {
  const trimmed = path?.trim()
  return trimmed ? trimmed : null
}

function collectKnownProjectPaths(
  input: BuildNewSessionProjectsInput,
  normalizedCurrent: string | null,
) {
  const seen = new Set<string>()
  const addPath = (raw: string | null) => {
    const normalized = normalizePath(raw)
    if (normalized) seen.add(normalized)
  }
  if (normalizedCurrent) addPath(normalizedCurrent)
  for (const path of input.favoriteProjects) addPath(path)
  for (const path of input.recentProjects) addPath(path)
  for (const use of input.projectUse) addPath(use.projectPath)
  for (const session of input.sessions) addPath(session.projectPath)
  for (const group of input.parallelWaggleGroups) addPath(group.projectPath)
  return [...seen]
}

function countProjectRows(
  sessions: readonly SessionSummary[],
  pinned: ReadonlySet<string>,
  parallelWaggleGroups: readonly ParallelWaggleGroupSummary[],
) {
  const memberIds = new Set(
    parallelWaggleGroups.flatMap((group) =>
      group.members.map((member) => String(member.sessionId)),
    ),
  )
  const activeByPath = new Map<string, number>()
  const pinnedByPath = new Map<string, number>()

  for (const session of sessions) {
    const path = normalizePath(session.projectPath)
    if (!path) continue
    const id = String(session.id)
    if (isHiddenSidebarWorker(session, pinned)) continue
    if (pinned.has(id)) {
      pinnedByPath.set(path, (pinnedByPath.get(path) ?? 0) + 1)
      continue
    }
    if (!memberIds.has(id)) {
      activeByPath.set(path, (activeByPath.get(path) ?? 0) + 1)
    }
  }

  for (const group of parallelWaggleGroups) {
    const path = normalizePath(group.projectPath)
    if (path) activeByPath.set(path, (activeByPath.get(path) ?? 0) + 1)
  }

  return { activeByPath, pinnedByPath }
}

const NO_USE = { sessionCount: 0, lastSessionAt: 0 } as const

/**
 * Every project OpenWaggle knows, whether or not the sidebar currently lists it: favorites, recent
 * projects, the current project, projects used lately, and every project owned by a loaded Session.
 *
 * Favorites come first, then every other project. Each group is ordered by **Project use**
 * (CONTEXT.md): most Sessions started in the last 30 days first, then the most recent of them,
 * then by displayed name. The open project takes no special place.
 */
export function buildNewSessionProjectOptions(input: BuildNewSessionProjectsInput) {
  const pinned = new Set(input.pinnedSessionIds.map(String))
  const normalizedCurrent = normalizePath(input.currentProjectPath)
  const knownPaths = collectKnownProjectPaths(input, normalizedCurrent)
  const { activeByPath, pinnedByPath } = countProjectRows(
    input.sessions,
    pinned,
    input.parallelWaggleGroups,
  )

  const favorites = new Set(input.favoriteProjects.map((path) => path.trim()))
  const useByPath = new Map(input.projectUse.map((use) => [use.projectPath, use]))

  const options = knownPaths.map((path) => ({
    option: {
      path,
      label: input.projectDisplayNames[path]?.trim() || projectName(path),
      isCurrent: path === normalizedCurrent,
      isFavorite: favorites.has(path),
      activeCount: activeByPath.get(path) ?? 0,
      pinnedCount: pinnedByPath.get(path) ?? 0,
    } satisfies NewSessionProjectOption,
    use: useByPath.get(path) ?? NO_USE,
  }))

  return options
    .sort(
      (left, right) =>
        Number(right.option.isFavorite) - Number(left.option.isFavorite) ||
        right.use.sessionCount - left.use.sessionCount ||
        right.use.lastSessionAt - left.use.lastSessionAt ||
        left.option.label.localeCompare(right.option.label) ||
        left.option.path.localeCompare(right.option.path),
    )
    .map(({ option }) => option)
}

const CHAT_QUERY_TERMS = ['no project', 'new chat', 'chat'] as const

export function matchesNewChatOption(query: string) {
  const normalized = query.trim().toLowerCase()
  if (normalized === '') return true
  return CHAT_QUERY_TERMS.some((term) => term.includes(normalized))
}

export function filterNewSessionProjects(
  options: readonly NewSessionProjectOption[],
  query: string,
) {
  const normalized = query.trim().toLowerCase()
  if (normalized === '') return options
  return options.filter(
    (option) =>
      option.label.toLowerCase().includes(normalized) ||
      option.path.toLowerCase().includes(normalized),
  )
}

import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'
import { projectName } from '@/shared/lib/format'

export interface NewSessionProjectOption {
  readonly path: string
  readonly label: string
  readonly isCurrent: boolean
  /** Unpinned visible rows in the sidebar (Sessions + Parallel Waggle groups). */
  readonly activeCount: number
  /** Pinned Sessions belonging to this project, hoisted into the Pinned section. */
  readonly pinnedCount: number
  /** True when the project currently hides from the sidebar's Projects section. */
  readonly hiddenInSidebar: boolean
}

interface BuildNewSessionProjectsInput {
  readonly recentProjects: readonly string[]
  readonly currentProjectPath: string | null
  readonly sessions: readonly SessionSummary[]
  readonly pinnedSessionIds: readonly string[]
  readonly parallelWaggleGroups: readonly ParallelWaggleGroupSummary[]
  readonly projectDisplayNames: Readonly<Record<string, string>>
  readonly draftProjectPath: string | null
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
  for (const path of input.recentProjects) addPath(path)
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
    if (session.lineage?.role === 'worker' && !pinned.has(id)) continue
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

/**
 * Every project OpenWaggle knows, whether or not the sidebar currently lists it:
 * recent projects, the current project, and every project owned by a loaded Session.
 *
 * Ordered for quick picking: the open project first, then projects currently active in the
 * sidebar, then hidden (0-session) projects alphabetically by displayed name.
 */
export function buildNewSessionProjectOptions(input: BuildNewSessionProjectsInput) {
  const pinned = new Set(input.pinnedSessionIds.map(String))
  const normalizedCurrent = normalizePath(input.currentProjectPath)
  const normalizedDraft = normalizePath(input.draftProjectPath)
  const knownPaths = collectKnownProjectPaths(input, normalizedCurrent)
  const { activeByPath, pinnedByPath } = countProjectRows(
    input.sessions,
    pinned,
    input.parallelWaggleGroups,
  )

  const options: NewSessionProjectOption[] = knownPaths.map((path) => {
    const activeCount = activeByPath.get(path) ?? 0
    const pinnedCount = pinnedByPath.get(path) ?? 0
    return {
      path,
      label: input.projectDisplayNames[path]?.trim() || projectName(path),
      isCurrent: path === normalizedCurrent,
      activeCount,
      pinnedCount,
      hiddenInSidebar: activeCount === 0 && path !== normalizedDraft,
    }
  })

  return options.sort((left, right) => {
    if (left.isCurrent !== right.isCurrent) return left.isCurrent ? -1 : 1
    const leftActive = left.activeCount > 0 ? 1 : 0
    const rightActive = right.activeCount > 0 ? 1 : 0
    if (leftActive !== rightActive) return rightActive - leftActive
    return left.label.localeCompare(right.label) || left.path.localeCompare(right.path)
  })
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

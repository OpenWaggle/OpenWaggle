import type { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { findChangeRequestSearchMatch } from '@shared/utils/change-request-search-match'
import { projectName } from '@/shared/lib/format'

/** A Session's linked change requests, as the sidebar's glyph read holds them; none when unread. */
export type SidebarRequestsOf = (sessionId: SessionId) => readonly LinkedChangeRequestGlyph[]

export function appendUniqueSidebarSessions(
  current: readonly SessionSummary[],
  incoming: readonly SessionSummary[],
) {
  const byId = new Map(current.map((session) => [String(session.id), session]))
  for (const session of incoming) byId.set(String(session.id), session)
  return [...byId.values()]
}

/**
 * The Session's title or its project's name holds the query, or one of its linked change
 * requests matches it (`changeRequestSearchMatch`, the Host's catalog search matches the same).
 */
export function sidebarSessionMatchesText(
  session: SessionSummary,
  query: string,
  projectDisplayNames: Readonly<Record<string, string>>,
  requests: readonly LinkedChangeRequestGlyph[] = [],
) {
  if (query === '') return true
  const projectPath = session.projectPath ?? ''
  const nativeName = projectPath === '' ? '' : projectName(projectPath)
  const customName = projectDisplayNames[projectPath] ?? ''
  return (
    [session.title, nativeName, customName].some((value) => value.toLowerCase().includes(query)) ||
    findChangeRequestSearchMatch(requests, query) !== null
  )
}

export function mergeVisibleSidebarSessions(input: {
  readonly loadedSessions: readonly SessionSummary[]
  readonly remoteSessions: readonly SessionSummary[]
  readonly normalizedQuery: string
  readonly projectDisplayNames: Readonly<Record<string, string>>
  readonly requestsOf?: SidebarRequestsOf
}) {
  const loadedMatches = input.loadedSessions.filter((session) =>
    sidebarSessionMatchesText(
      session,
      input.normalizedQuery,
      input.projectDisplayNames,
      input.requestsOf?.(session.id),
    ),
  )
  // A loaded catalog entry is re-read whenever a Worker below it starts or settles a Run (ADR
  // 0065); the Host's search copy is not, so the loaded entry wins for the same id.
  const loadedById = new Map(input.loadedSessions.map((session) => [String(session.id), session]))
  return appendUniqueSidebarSessions(
    loadedMatches,
    input.remoteSessions.map((session) => loadedById.get(String(session.id)) ?? session),
  )
}

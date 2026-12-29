import type { SessionSummary } from '@shared/types/session'
import { useEffect } from 'react'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'

/**
 * The Sessions the palette's query can find by a linked change request (#702): the loaded ones,
 * and those Sidebar search's Host Session search finds beyond them for this query, with the
 * requests the sidebar read for each. The palette hands its query to the sidebar
 * (`paletteQuery`), which runs the search and the read: the palette's chunk importing either
 * would split a chunk off the window's first load (`renderer.chat-ready.requests`).
 */
export function useHostFoundRequestSessions(
  loadedSessions: readonly SessionSummary[],
  query: string,
) {
  const rows = useSidebarChangeRequestStore((state) => state.rows)
  const paletteFound = useSidebarChangeRequestStore((state) => state.paletteFound)
  const setPaletteQuery = useSidebarChangeRequestStore((state) => state.setPaletteQuery)
  useEffect(() => setPaletteQuery(query), [query, setPaletteQuery])
  // The palette closed: the sidebar's search and read for it end.
  useEffect(() => () => setPaletteQuery(''), [setPaletteQuery])
  const loadedIds = new Set(loadedSessions.map((session) => String(session.id)))
  const hostFound = paletteFound.filter((session) => !loadedIds.has(String(session.id)))
  return {
    sessions: [...loadedSessions, ...hostFound],
    requestsOf: (sessionId: SessionSummary['id']) => rows.get(sessionId)?.requests ?? [],
  }
}

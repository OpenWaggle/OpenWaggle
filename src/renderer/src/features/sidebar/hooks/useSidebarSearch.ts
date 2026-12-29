import type { SessionSummary } from '@shared/types/session'
import { useMemo, useState } from 'react'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import {
  keepShownSearchOrder,
  normalizeSidebarSearchQuery,
  rankSidebarSearchResults,
} from '../lib/sidebar-search-ranking'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'
import { sidebarSessionMatchesText } from './remote-sidebar-session-results'
import { useRemoteSidebarSessions } from './useRemoteSidebarSessions'

interface SidebarSearchInput {
  /** Every loaded Session, with no search applied. */
  readonly loadedSessions: readonly SessionSummary[]
  /** The rows the sidebar lists (Pinned, Projects and Chats), excluding unpinned Workers. */
  readonly listedSessions: readonly SessionSummary[]
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly recentProjects: readonly string[]
  readonly projectDisplayNames: Readonly<Record<string, string>>
}

interface ShownSearchOrder {
  /** The search the ids were shown for: its chip and its query. */
  readonly key: string
  readonly ids: readonly string[]
}

const NO_SHOWN_ORDER: ShownSearchOrder = { key: '', ids: [] }

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Sidebar search (ADR 0093, decisions 11 and 12): the text and the chip from the search store, and
 * the one ranked list that takes the place of the sections while either is set.
 *
 * Text-only search reads the loaded catalog and Host pages (`useRemoteSidebarSessions`), matching a
 * title and a project's folder or display name. A State chip filters only the rows the sidebar
 * lists, so every chip count equals the rows its list shows and hidden Workers never appear.
 */
export function useSidebarSearch(input: SidebarSearchInput) {
  const searchState = useSidebarFilterStore((s) => s.activeState)
  const toggleSearchState = useSidebarFilterStore((s) => s.toggleState)
  const query = useSidebarFilterStore((s) => s.query)
  const setQuery = useSidebarFilterStore((s) => s.setQuery)
  const normalizedQuery = normalizeSidebarSearchQuery(query)
  const active = searchState !== null || normalizedQuery !== ''
  const requestRows = useSidebarChangeRequestStore((s) => s.rows)
  const requestsOf = (session: SessionSummary) => requestRows.get(session.id)?.requests ?? []

  const projectPaths = useMemo(
    () => [
      ...input.recentProjects,
      ...Object.keys(input.projectDisplayNames),
      ...input.loadedSessions.flatMap((session) =>
        session.projectPath === null ? [] : [session.projectPath],
      ),
    ],
    [input.projectDisplayNames, input.recentProjects, input.loadedSessions],
  )
  const remote = useRemoteSidebarSessions({
    // State chips filter only listed sidebar rows, so no Host search runs while a chip is active.
    query: searchState === null ? query : '',
    loadedSessions: input.loadedSessions,
    projectPaths,
    projectDisplayNames: input.projectDisplayNames,
  })

  const candidates =
    searchState === null
      ? remote.sessions
      : input.listedSessions.filter(
          (session) =>
            session.archived !== true &&
            input.stateOf(session) === searchState &&
            sidebarSessionMatchesText(
              session,
              normalizedQuery,
              input.projectDisplayNames,
              requestsOf(session),
            ),
        )

  const key = active ? `${searchState ?? ''}\u0001${normalizedQuery}` : ''
  const ranked = active ? rankSidebarSearchResults(candidates, normalizedQuery, requestsOf) : []
  const [shown, setShown] = useState(NO_SHOWN_ORDER)
  const results = keepShownSearchOrder(shown.key === key ? shown.ids : [], ranked)
  const resultIds = results.map((session) => String(session.id))
  /*
   * The order on screen is remembered by setting state while rendering, React's pattern for
   * information from earlier renders; the condition settles on the second pass, because that
   * pass computes the same ids.
   */
  if (shown.key !== key || !sameIds(shown.ids, resultIds)) setShown({ key, ids: resultIds })

  return {
    /** A query or a chip is set, so the list takes the place of the sections. */
    active,
    /** Which search the list shows, its chip and its query; empty while none is set. */
    key,
    query,
    setQuery,
    /** The State chip whose list is open, or null. */
    state: searchState,
    toggleState: toggleSearchState,
    results,
    hasMore: active && searchState === null && remote.hasMore,
    loadMore: remote.loadMore,
  }
}

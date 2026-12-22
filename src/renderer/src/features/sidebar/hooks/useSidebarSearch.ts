import type { SessionSummary } from '@shared/types/session'
import { useMemo, useState } from 'react'
import {
  keepShownSearchOrder,
  normalizeSidebarSearchQuery,
  rankSidebarSearchResults,
} from '../lib/sidebar-search-ranking'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'
import { useRemoteSidebarSessions } from './useRemoteSidebarSessions'

interface SidebarSearchInput {
  /** Every loaded Session, with no search applied. */
  readonly loadedSessions: readonly SessionSummary[]
  readonly recentProjects: readonly string[]
  readonly projectDisplayNames: Readonly<Record<string, string>>
}

interface ShownSearchOrder {
  /** The search the ids were shown for: its query. */
  readonly key: string
  readonly ids: readonly string[]
}

const NO_SHOWN_ORDER: ShownSearchOrder = { key: '', ids: [] }

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Sidebar search (ADR 0093, decision 11): the text from the search store, and the one ranked list
 * that takes the place of the sections while it is set.
 *
 * Matches come from the loaded catalog and from Host pages (`useRemoteSidebarSessions`), which
 * match a title and a project's folder or display name. The first rows are ranked best match
 * first, then most recent. A page that lands after rows are on screen is ranked among itself and
 * added after them, so no row moves under the pointer or the keyboard highlight; a new query ranks
 * the list afresh.
 */
export function useSidebarSearch(input: SidebarSearchInput) {
  const query = useSidebarFilterStore((s) => s.query)
  const setQuery = useSidebarFilterStore((s) => s.setQuery)
  const normalizedQuery = normalizeSidebarSearchQuery(query)
  const active = normalizedQuery !== ''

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
    query,
    loadedSessions: input.loadedSessions,
    projectPaths,
    projectDisplayNames: input.projectDisplayNames,
  })

  const key = normalizedQuery
  const ranked = active ? rankSidebarSearchResults(remote.sessions, normalizedQuery) : []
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
    /** A query is set, so the list takes the place of the sections. */
    active,
    /** Which search the list shows, its normalized query; empty while none is set. */
    key,
    query,
    setQuery,
    results,
    hasMore: active && remote.hasMore,
    loadMore: remote.loadMore,
  }
}

import type { SessionSummary } from '@shared/types/session'
import { isChangeRequestReferenceQuery } from '@shared/utils/change-request-search-match'
import { codePointLength } from '@shared/utils/code-point-length'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  useSessionRemovalStore,
  useSessionStatusStore,
  withoutRemovedSessions,
} from '@/features/sessions/state'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import type { SidebarRemoteMode, SidebarSearchCursor } from './remote-sidebar-session-query'
import {
  appendUniqueSidebarSessions,
  mergeVisibleSidebarSessions,
} from './remote-sidebar-session-results'
import { useRemovedRemoteSessions } from './useRemovedRemoteSessions'

const REMOTE_SIDEBAR_SEARCH_MINIMUM_LENGTH = 3
const REMOTE_SIDEBAR_SEARCH_DEBOUNCE_MS = 150

/** A query too short for the Host's search, unless it names a change request by number (`#7`). */
function tooShortForHost(query: string) {
  return (
    codePointLength(query) < REMOTE_SIDEBAR_SEARCH_MINIMUM_LENGTH &&
    !isChangeRequestReferenceQuery(query)
  )
}

/**
 * Sidebar search's matches: the loaded catalog's, and Host pages of the Sessions it has not
 * loaded, which match a title, a project's folder or display name, or a linked change request's
 * number or title.
 */
export function useRemoteSidebarSessions(input: {
  readonly query: string
  readonly loadedSessions: readonly SessionSummary[]
  readonly projectPaths: readonly string[]
  readonly projectDisplayNames: Readonly<Record<string, string>>
}) {
  const normalizedQuery = input.query.trim().toLowerCase()
  const matchingProjectPaths = [...new Set(input.projectPaths)].filter((projectPath) => {
    const custom = input.projectDisplayNames[projectPath] ?? ''
    return custom.toLowerCase().includes(normalizedQuery)
  })
  const matchingProjectPathsKey = matchingProjectPaths.join('\u0000')
  const stableMatchingProjectPaths = useMemo(
    () => (matchingProjectPathsKey === '' ? [] : matchingProjectPathsKey.split('\u0000')),
    [matchingProjectPathsKey],
  )
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const mode = useRef<SidebarRemoteMode>({ kind: 'none' })
  const generation = useRef(0)
  const inFlightGeneration = useRef<number | null>(null)
  const removal = useRemovedRemoteSessions()
  const requestKey = `${normalizedQuery}\u0001${matchingProjectPathsKey}\u0001${String(removal.resyncToken)}`
  const activeRequestKey = useRef('')

  const settleFailure = useCallback((requestGeneration: number) => {
    if (generation.current !== requestGeneration) return
    mode.current = { kind: 'none' }
    setHasMore(false)
  }, [])

  const runPage = useCallback(
    (requestGeneration: number, request: () => Promise<void>) => {
      if (inFlightGeneration.current === requestGeneration) return
      inFlightGeneration.current = requestGeneration
      void request()
        .catch(() => settleFailure(requestGeneration))
        .finally(() => {
          if (inFlightGeneration.current === requestGeneration) {
            inFlightGeneration.current = null
          }
        })
    },
    [settleFailure],
  )

  const publishSearchPage = useCallback(
    async (
      query: string,
      projectPaths: readonly string[],
      cursor: SidebarSearchCursor | undefined,
      requestGeneration: number,
    ) => {
      const { hydrateSidebarSessions, querySidebarSearchPage } =
        await import('./remote-sidebar-session-query')
      const page = await querySidebarSearchPage(projectPaths, query, cursor)
      const hydrated = (
        await hydrateSidebarSessions(page.ids, (loaded) =>
          useSessionStatusStore.getState().hydratePersistedStatuses(loaded),
        )
      ).filter((session) => session.archived !== true)
      if (generation.current !== requestGeneration) return
      setSessions((current) => appendUniqueSidebarSessions(current, hydrated))
      mode.current = page.nextCursor
        ? { kind: 'search', query, projectPaths, cursor: page.nextCursor }
        : { kind: 'none' }
      setHasMore(page.nextCursor !== undefined)
    },
    [],
  )

  useEffect(() => {
    if (activeRequestKey.current === requestKey) return
    activeRequestKey.current = requestKey
    generation.current += 1
    const requestGeneration = generation.current
    setSessions([])
    setHasMore(false)
    if (normalizedQuery === '' || tooShortForHost(normalizedQuery)) {
      mode.current = { kind: 'none' }
      return
    }
    mode.current = {
      kind: 'search',
      query: normalizedQuery,
      projectPaths: stableMatchingProjectPaths,
    }
    const searchDelay = window.setTimeout(() => {
      runPage(requestGeneration, () =>
        publishSearchPage(
          normalizedQuery,
          stableMatchingProjectPaths,
          undefined,
          requestGeneration,
        ),
      )
    }, REMOTE_SIDEBAR_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(searchDelay)
  }, [normalizedQuery, publishSearchPage, requestKey, runPage, stableMatchingProjectPaths])

  const loadMore = useCallback(() => {
    const current = mode.current
    if (current.kind === 'none') return
    const requestGeneration = generation.current
    runPage(requestGeneration, () =>
      publishSearchPage(current.query, current.projectPaths, current.cursor, requestGeneration),
    )
  }, [publishSearchPage, runPage])

  const removals = useSessionRemovalStore((state) => state.removals)
  const requestRows = useSidebarChangeRequestStore((state) => state.rows)

  // The compiler memoizes this merge; it is not an identity any caller depends on.
  const visibleSessions = mergeVisibleSidebarSessions({
    loadedSessions: input.loadedSessions,
    remoteSessions: sessions.filter((session) => !removal.removed.has(String(session.id))),
    normalizedQuery,
    projectDisplayNames: input.projectDisplayNames,
    requestsOf: (sessionId) => requestRows.get(sessionId)?.requests ?? [],
  })

  return {
    sessions: withoutRemovedSessions(visibleSessions, removals),
    hasMore,
    loadMore,
  }
}

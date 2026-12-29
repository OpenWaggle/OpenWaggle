import { SessionId } from '@shared/types/brand'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import {
  type InfiniteData,
  infiniteQueryOptions,
  keepPreviousData,
  useInfiniteQuery,
} from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { api } from '@/shared/lib/ipc'
import type { FoundSession } from '../model/session-link-choices'

/* "Link to session…" (story 21): the project's Sessions, read from the Host a page at a time. */

/** A page the person reads a screen of at a time; more come with "Load more sessions". */
export const SESSION_LINK_PAGE_SIZE = 50

/** Long enough to skip the keystrokes of a word, short enough that results follow the typing. */
const SEARCH_DEBOUNCE_MS = 120

interface SessionLinkPage {
  readonly sessions: readonly FoundSession[]
  readonly nextCursor?: string
}

/**
 * One page of the project's Sessions that are not archived, newest first, as the sidebar's search
 * reads them (`sessions:query` list): every Session the Host keeps, not only those the window
 * has loaded. With text, the Host's catalog search decides what matches.
 */
async function readSessionLinkPage(
  projectPath: string,
  searchText: string,
  cursor: string | undefined,
) {
  const response = await api.querySessionControl({
    contractVersion: SESSION_QUERY_CONTRACT_VERSION,
    requestId: crypto.randomUUID(),
    query: {
      operation: 'list',
      archived: false,
      projectPath,
      limit: SESSION_LINK_PAGE_SIZE,
      ...(searchText === '' ? {} : { searchText }),
      ...(cursor === undefined ? {} : { cursor }),
    },
  })
  if (response.outcome.operation !== 'list' || !('sessions' in response.outcome)) {
    throw new Error('The Session list returned an unexpected response.')
  }
  const { sessions, nextCursor } = response.outcome
  const page: SessionLinkPage = {
    sessions: sessions.map((session) => ({
      sessionId: SessionId(session.sessionId),
      title: session.title,
      projectPath: session.projectPath,
      archived: session.archived,
    })),
    ...(nextCursor === undefined ? {} : { nextCursor }),
  }
  return page
}

function sessionLinkPagesOptions(projectPath: string, searchText: string) {
  return infiniteQueryOptions<
    SessionLinkPage,
    Error,
    InfiniteData<SessionLinkPage>,
    ReturnType<typeof changeRequestPageKeys.sessionLinkChoices>,
    string | undefined
  >({
    queryKey: changeRequestPageKeys.sessionLinkChoices(projectPath, searchText),
    queryFn: ({ pageParam }) => readSessionLinkPage(projectPath, searchText, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    // Sessions come and go and get renamed while the page is open: read them each time it opens.
    staleTime: 0,
  })
}

/** The typed text once it stops changing; clearing it applies at once. */
function useSettledText(text: string) {
  const [settled, setSettled] = useState(text)
  if (text === '' && settled !== text) setSettled(text)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [text])
  return text === '' ? text : settled
}

/**
 * The pages read so far for the project and the typed text. The earlier results stay on screen
 * while the next text's load, and `settled` is false until the shown results are the typed
 * text's, so the picker does not say "no match" for text it has not searched yet.
 */
export function useSessionLinkPages(projectPath: string, typed: string) {
  const text = typed.trim()
  const searchText = useSettledText(text)
  const query = useInfiniteQuery(sessionLinkPagesOptions(projectPath, searchText))
  return {
    found: query.data?.pages.flatMap((page) => page.sessions) ?? [],
    loading: query.isPending,
    failed: query.isError,
    settled: searchText === text && !query.isPlaceholderData && query.isSuccess,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => query.fetchNextPage(),
    retry: () => query.refetch(),
  }
}

import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import {
  hashKey,
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { api } from '@/shared/lib/ipc'
import { figureKeepingLastCounts } from './change-request-figure-counts'
import { changeRequestPageKeys } from './change-request-page-keys'
import { useChangeRequestPageEvents } from './change-request-page-events'
import { freshListArguments } from './change-request-refresh'

/*
 * The Pull requests page's list and the Sidebar's figure (issue #702, stories 34 to 37, ADR
 * 0108). Both go through the Host's change-request service, which caches each host's answer for
 * 10 s, and both are read again on `change-requests-changed`. A call that never reached the Host
 * (an older Host, a lost connection) is the query's `error`; a host that could not be read is a
 * failed `outcome` in its own part, beside the hosts that answered.
 */

/** How long a list or the figure stays fresh in the window. */
const LIST_STALE_MS = 30_000
/** The figure is read again this often while the Sidebar shows it, as requests are asked of the person elsewhere. */
const FIGURE_REFRESH_MS = 5 * 60_000

/**
 * The first page of every host for a view (`review-requested`, `mine` or `involved`), a state and story 36's
 * filters: `ChangeRequestPageList`, one `ChangeRequestHostList` per host with its `scope`
 * (`host` or `projects`) and an `outcome` of rows (`ChangeRequestSummary`) and a `nextCursor`.
 * `result` is null while the first read runs; `error` says why the Host could not be asked.
 */
export function useChangeRequestList(query: ChangeRequestListQuery | null) {
  useChangeRequestPageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.list(query ?? { view: 'mine', state: 'open', filters: {} }),
      queryFn:
        query === null
          ? skipToken
          : () => api.listHostChangeRequests(query, ...freshListArguments()),
      staleTime: LIST_STALE_MS,
    }),
  )
  return {
    result: read.data ?? null,
    refreshing: read.isFetching,
    error: read.error,
    readAt: read.dataUpdatedAt,
  }
}

/**
 * One host's next page, after the `nextCursor` its previous page answered: a
 * `ChangeRequestPageList` holding that host alone. A screen renders one reader per page it
 * shows. A null cursor reads nothing.
 */
export function useChangeRequestHostPage(
  query: ChangeRequestListQuery,
  host: string,
  cursor: string | null,
) {
  useChangeRequestPageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.hostPage(query, host, cursor ?? ''),
      queryFn:
        cursor === null
          ? skipToken
          : () =>
              api.listHostChangeRequests(
                { ...query, page: { host, cursor } },
                ...freshListArguments(),
              ),
      staleTime: LIST_STALE_MS,
    }),
  )
  return { result: read.data ?? null, refreshing: read.isFetching, error: read.error }
}

const HOST_PAGE_KEY_LENGTH = changeRequestPageKeys.hostPage(
  { view: 'mine', state: 'open', filters: {} },
  '',
  '',
).length

/**
 * The addresses on the later pages read for each query, in the order of `queries`, counting only
 * the pages `shown` names by their hashed key: the pages "Show more" shows, for any host. A list
 * that shows a request once reads them to leave out, from a lower group's later pages, a request a
 * higher group's later page shows.
 */
export function useReadHostPageUrls(
  queries: readonly ChangeRequestListQuery[],
  shown: (pageId: string) => boolean,
) {
  const queryClient = useQueryClient()
  // One line of space-separated addresses per query: text, so an unchanged answer is equal.
  const snapshot = () =>
    queries
      .map((query) =>
        shownHostPages(queryClient, query, shown)
          .flatMap(([, page]) => page.hosts)
          .flatMap((part) => (part.outcome.ok ? part.outcome.value.items : []))
          .map((row) => row.url)
          .join(' '),
      )
      .join('\n')
  const text = useSyncExternalStore((onChange) => onHostPageAnswer(queryClient, onChange), snapshot)
  return text.split('\n').map((line) => (line === '' ? [] : line.split(' ')))
}

/** The later pages of `query` read so far that `shown` names, with their keys. */
function shownHostPages(
  queryClient: QueryClient,
  query: ChangeRequestListQuery,
  shown: (pageId: string) => boolean,
) {
  return queryClient
    .getQueriesData<ChangeRequestPageList>({ queryKey: changeRequestPageKeys.list(query) })
    .filter(([key]) => key.length === HOST_PAGE_KEY_LENGTH && shown(hashKey(key)))
    .flatMap(([key, page]) => (page === undefined ? [] : [[key, page] as const]))
}

/**
 * Only an answer or a removal changes what the later pages hold; a query added while a screen
 * renders would otherwise update a reader during that render.
 */
function onHostPageAnswer(queryClient: QueryClient, onChange: () => void) {
  return queryClient.getQueryCache().subscribe((event) => {
    const answered = event.type === 'updated' && event.action.type === 'success'
    if (answered || event.type === 'removed') onChange()
  })
}

/**
 * The answers of the later pages read for `queries` that `shown` names, as `useReadHostPageUrls`
 * counts them: for the rows of every page the list shows, such as a synced request's copies.
 */
export function useReadHostPageLists(
  queries: readonly ChangeRequestListQuery[],
  shown: (pageId: string) => boolean,
) {
  const queryClient = useQueryClient()
  const pagesOf = () => queries.flatMap((query) => shownHostPages(queryClient, query, shown))
  // Each shown page's key and answer time: text, so an unchanged cache is equal.
  useSyncExternalStore(
    (onChange) => onHostPageAnswer(queryClient, onChange),
    () =>
      pagesOf()
        .map(([key]) => `${hashKey(key)}@${String(queryClient.getQueryState(key)?.dataUpdatedAt)}`)
        .join('\n'),
  )
  return pagesOf().map(([, page]) => page)
}

/**
 * The Sidebar's figure (`ChangeRequestReviewFigure`): open requests waiting on the person's review
 * across hosts, `capped` when it means "at least" ("20+"), and each host's own count or failure. A
 * host whose read fails after it answered keeps its last count. Null until the first read answers.
 */
export function useChangeRequestFigure() {
  useChangeRequestPageEvents()
  const queryClient = useQueryClient()
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.figure,
      queryFn: async () =>
        figureKeepingLastCounts(
          queryClient.getQueryData<ChangeRequestReviewFigure>(changeRequestPageKeys.figure),
          await api.readChangeRequestFigure(...freshListArguments()),
        ),
      staleTime: LIST_STALE_MS,
      refetchInterval: FIGURE_REFRESH_MS,
    }),
  )
  return { figure: read.data ?? null, error: read.error }
}

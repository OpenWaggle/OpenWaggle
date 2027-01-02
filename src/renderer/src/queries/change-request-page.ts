import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
  ChangeRequestPageRow,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import {
  hashKey,
  type QueryClient,
  queryOptions,
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { api } from '@/shared/lib/ipc'
import { figureKeepingLastCounts } from './change-request-figure-counts'
import { changeRequestPageKeys } from './change-request-page-keys'
import { useChangeRequestPageEvents } from './change-request-page-events'
import { freshListArguments, hostListArguments } from './change-request-refresh'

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

const IDLE_LIST_QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }

/** Query options for reading every host of a view in one call. */
export function changeRequestListQueryOptions(
  query: ChangeRequestListQuery | null,
  enabled = true,
) {
  return queryOptions({
    queryKey: changeRequestPageKeys.list(query ?? IDLE_LIST_QUERY),
    queryFn:
      !enabled || query === null
        ? skipToken
        : () => api.listHostChangeRequests(query, ...freshListArguments()),
    staleTime: LIST_STALE_MS,
  })
}

/** Query options for reading one connected host of a view in parallel with the others. */
export function changeRequestHostListQueryOptions(
  query: ChangeRequestListQuery | null,
  host: string,
) {
  return queryOptions({
    queryKey: changeRequestPageKeys.hostList(query ?? IDLE_LIST_QUERY, host),
    queryFn:
      query === null
        ? skipToken
        : () => api.listHostChangeRequests(query, ...hostListArguments(host)),
    staleTime: LIST_STALE_MS,
  })
}

/**
 * The first page of every host for a view (`review-requested`, `mine` or `involved`), a state and story 36's
 * filters: `ChangeRequestPageList`, one `ChangeRequestHostList` per host with its `scope`
 * (`host` or `projects`) and an `outcome` of rows (`ChangeRequestSummary`) and a `nextCursor`.
 * `result` is null while the first read runs; `error` says why the Host could not be asked.
 */
export function useChangeRequestList(query: ChangeRequestListQuery | null) {
  useChangeRequestPageEvents()
  const read = useQuery(changeRequestListQueryOptions(query))
  return {
    result: read.data ?? null,
    refreshing: read.isFetching,
    error: read.error,
    readAt: read.dataUpdatedAt,
  }
}

const MULTI_HOST_MIN = 2
const NO_PENDING_HOSTS: readonly string[] = []

interface ProgressiveQueryResult {
  readonly data: ChangeRequestPageList | undefined
  readonly isFetching: boolean
  readonly isError: boolean
  readonly error: unknown
  readonly dataUpdatedAt: number
}

function keptFallbackParts(
  fallbackData: ChangeRequestPageList | undefined,
  liveParts: readonly ChangeRequestPageList['hosts'][number][],
  pendingHosts: readonly string[],
) {
  if (fallbackData === undefined || pendingHosts.length === 0) return []
  const pending = new Set(pendingHosts.map((host) => host.toLowerCase()))
  const answered = new Set(liveParts.map((part) => part.host.toLowerCase()))
  return fallbackData.hosts.filter((part) => {
    const key = part.host.toLowerCase()
    return pending.has(key) && !answered.has(key)
  })
}

function mergeHostQueries(
  splitHosts: readonly string[],
  queries: readonly ProgressiveQueryResult[],
  fallbackData: ChangeRequestPageList | undefined,
  fallbackUpdatedAt: number,
) {
  const answered = queries.flatMap((entry) => (entry.data === undefined ? [] : [entry.data]))
  const pendingHosts = splitHosts.filter((_host, index) => {
    const entry = queries[index]
    return entry !== undefined && entry.data === undefined && !entry.isError
  })
  const firstError = queries.find((entry) => entry.error !== null)?.error ?? null
  const readTimes = queries.map((entry) => entry.dataUpdatedAt).filter((time) => time > 0)
  const liveParts = answered.flatMap((entry) => entry.hosts)
  const fallbackParts = keptFallbackParts(fallbackData, liveParts, pendingHosts)
  const combined = [...liveParts, ...fallbackParts]
  const fallbackReadAt = fallbackParts.length > 0 ? fallbackUpdatedAt : 0
  return {
    result: answered.length === 0 && fallbackParts.length === 0 ? null : { hosts: combined },
    refreshing: queries.some((entry) => entry.isFetching),
    error: firstError,
    readAt: readTimes.length > 0 ? Math.min(...readTimes) : fallbackReadAt,
    pendingHosts,
  }
}

/**
 * Progressive per-host list reader: fans out per host when 2+ hosts are connected and keeps any
 * already-fetched combined result as fallback while split queries settle.
 */
export function useProgressiveChangeRequestList(
  query: ChangeRequestListQuery | null,
  connectedHosts: readonly string[],
) {
  useChangeRequestPageEvents()
  const splitHosts =
    query !== null && query.filters.hosts === undefined && connectedHosts.length >= MULTI_HOST_MIN
      ? connectedHosts
      : null
  const single = useQuery(changeRequestListQueryOptions(query, splitHosts === null))
  const hostQueries = useQueries({
    queries:
      splitHosts === null
        ? []
        : splitHosts.map((host) => changeRequestHostListQueryOptions(query, host)),
  })
  if (splitHosts !== null) {
    return mergeHostQueries(splitHosts, hostQueries, single.data, single.dataUpdatedAt)
  }
  return {
    result: single.data ?? null,
    refreshing: single.isFetching,
    error: single.error,
    readAt: single.dataUpdatedAt,
    pendingHosts: NO_PENDING_HOSTS,
  }
}

/** Query options for reading the Host's persisted/in-memory last-known list snapshot once. */
export function changeRequestCachedListQueryOptions(
  query: ChangeRequestListQuery | null,
  enabled: boolean,
) {
  return queryOptions({
    queryKey: changeRequestPageKeys.cachedList(query ?? IDLE_LIST_QUERY),
    queryFn:
      !enabled || query === null
        ? skipToken
        : () => api.listHostChangeRequests(query, { cached: true }),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** Reads the Host's last-known list snapshot once (zero provider network calls) when enabled. */
export function useCachedChangeRequestList(query: ChangeRequestListQuery | null, enabled: boolean) {
  const read = useQuery(changeRequestCachedListQueryOptions(query, enabled))
  return read.data ?? null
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
 * higher group's later page shows. `keep` leaves out the rows a list does not draw (a search's).
 */
export function useReadHostPageUrls(
  queries: readonly ChangeRequestListQuery[],
  shown: (pageId: string) => boolean,
  keep: (row: ChangeRequestPageRow) => boolean = () => true,
) {
  const queryClient = useQueryClient()
  // One line of space-separated addresses per query: text, so an unchanged answer is equal.
  const snapshot = () =>
    queries
      .map((query) =>
        shownHostPages(queryClient, query, shown)
          .flatMap(([, page]) => page.hosts)
          .flatMap((part) => (part.outcome.ok ? part.outcome.value.items : []))
          .filter(keep)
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

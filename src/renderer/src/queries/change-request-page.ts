import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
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

/**
 * The Sidebar's figure (`ChangeRequestReviewFigure`): open requests waiting on the person's review
 * across hosts, `capped` when it means "at least" ("20+"), and each host's own count or failure.
 * Null until the first read answers.
 */
export function useChangeRequestFigure() {
  useChangeRequestPageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.figure,
      queryFn: () => api.readChangeRequestFigure(...freshListArguments()),
      staleTime: LIST_STALE_MS,
      refetchInterval: FIGURE_REFRESH_MS,
    }),
  )
  return { figure: read.data ?? null, error: read.error }
}

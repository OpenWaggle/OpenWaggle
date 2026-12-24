import { LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS } from '@shared/schemas/linked-change-request'
import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import {
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import {
  invalidateLinkedChangeRequestSessions,
  useLinkedChangeRequestEvents,
} from './linked-change-request-events'
import {
  type LinkedChangeRequestView,
  linkedChangeRequestViews,
  sessionChangeRequestRows,
} from './linked-change-request-view'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * Linked change requests in the window (glossary: Linked change request): one Session's links for
 * the Summary, inspector and Composer, the many-Session summaries for the sidebar, and the
 * person's link, unlink and watch. The Host serves them all; nothing here asks a provider.
 */

const NO_VIEWS: readonly LinkedChangeRequestView[] = []
const NO_ROWS = sessionChangeRequestRows({ summaries: [], truncated: false })

/** One Session's links, oldest first (`linked-change-requests:list`); none to read for null. */
export function sessionLinkedChangeRequestsQueryOptions(sessionId: SessionId | null) {
  return queryOptions({
    queryKey: changeRequestQueryKeys.sessionLinkedChangeRequests(sessionId),
    queryFn: sessionId === null ? skipToken : () => api.listLinkedChangeRequests(sessionId),
    // The Host's event says when they change.
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** The key's ids for each id list a caller passed, so an unchanged list is not sorted again. */
const summaryIdsByList = new WeakMap<readonly SessionId[], readonly SessionId[]>()

/**
 * The ids a summaries read names: the first `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS` in the
 * caller's (the sidebar's) order, each once, then sorted, so a reordered sidebar reads nothing
 * again and a long one reads the rows it shows first. A caller that passes the same array while
 * its ids stay the same gets the same key array back.
 */
function summaryIds(sessionIds: readonly SessionId[] | null) {
  if (sessionIds === null) return null
  const known = summaryIdsByList.get(sessionIds)
  if (known !== undefined) return known
  const ids = [...new Set(sessionIds)].slice(0, LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS).sort()
  summaryIdsByList.set(sessionIds, ids)
  return ids
}

/** Compact summaries of many Sessions' links (`linked-change-requests:summaries`). */
export function linkedChangeRequestSummariesQueryOptions(sessionIds: readonly SessionId[] | null) {
  const ids = summaryIds(sessionIds)
  return queryOptions({
    queryKey: changeRequestQueryKeys.linkedChangeRequestSummaries(ids),
    queryFn: () =>
      ids === null
        ? api.listLinkedChangeRequestSummaries()
        : api.listLinkedChangeRequestSummaries(ids),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/**
 * One Session's linked requests as the pull request screens show them, kept current by the Host's
 * `session-change-requests-changed` event. `error` is the Host's refusal, such as an older Host
 * that has no linked change requests.
 */
export function useSessionLinkedChangeRequests(sessionId: SessionId | null) {
  useLinkedChangeRequestEvents()
  const query = useQuery({
    ...sessionLinkedChangeRequestsQueryOptions(sessionId),
    select: linkedChangeRequestViews,
  })
  return {
    requests: query.data ?? NO_VIEWS,
    loaded: query.isSuccess,
    error: query.isError
      ? ipcFailureMessage(query.error, 'Could not read linked change requests.')
      : null,
  }
}

/**
 * The sidebar's change request glyphs for the named Sessions (null: the most recently updated
 * ones), by Session id, kept current like `useSessionLinkedChangeRequests`. A Session with no
 * links has no row. At most `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS` ids are read. `failed`
 * while the last read was refused or never answered.
 */
export function useLinkedChangeRequestSummaries(sessionIds: readonly SessionId[] | null) {
  useLinkedChangeRequestEvents()
  const query = useQuery({
    ...linkedChangeRequestSummariesQueryOptions(sessionIds),
    select: sessionChangeRequestRows,
  })
  return { ...(query.data ?? NO_ROWS), loaded: query.isSuccess, failed: query.isError }
}

/** A link, unlink or watch call the Host never answered: an older Host, or a lost connection. */
export interface LinkedChangeRequestCallFailure {
  readonly status: 'failed'
  readonly message: string
}

/**
 * Every answer but a failure or a refusal says what the Session's links are now: `not-linked`,
 * `unchanged` and `not-watched` too, so links read before another window changed them are read
 * again rather than kept.
 */
const UNSETTLED: ReadonlySet<string> = new Set(['failed', 'refused'])

async function call<Result extends { readonly status: string }>(
  queryClient: QueryClient,
  sessionId: SessionId,
  send: () => Promise<Result>,
  fallback: string,
) {
  try {
    const result = await send()
    if (!UNSETTLED.has(result.status)) {
      await invalidateLinkedChangeRequestSessions(queryClient, [sessionId])
    }
    return result
  } catch (error) {
    const failure: LinkedChangeRequestCallFailure = {
      status: 'failed',
      message: ipcFailureMessage(error, fallback),
    }
    return failure
  }
}

/**
 * The person's link, unlink and watch for one Session. Each answers the Host's result (a refusal
 * carries a `message` to show) or `failed` with a message when the call did not reach the Host.
 */
export function useLinkedChangeRequestActions(sessionId: SessionId) {
  const queryClient = useQueryClient()
  return {
    link: (target: LinkedChangeRequestTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.linkChangeRequest(sessionId, target),
        'Could not link the change request.',
      ),
    unlink: (target: LinkedChangeRequestTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.unlinkChangeRequest(sessionId, target),
        'Could not unlink the change request.',
      ),
    startWatch: (target: LinkedChangeRequestTarget, until: ChangeRequestWatchUntil) =>
      call(
        queryClient,
        sessionId,
        () => api.startChangeRequestWatch(sessionId, target, until),
        'Could not watch the change request.',
      ),
    stopWatch: (target: LinkedChangeRequestTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.stopChangeRequestWatch(sessionId, target),
        'Could not stop watching the change request.',
      ),
  }
}

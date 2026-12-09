import { sessionHostFailureHealsByWaiting } from '@shared/domain/session-host-unreachable'
import type { QueryState } from '@tanstack/react-query'

/**
 * The first wait before a panel whose read failed asks again. A Session Host that stops refuses
 * every read; when it is back, its resync reads failed queries again, and this covers the case no
 * resync follows (a drain that ended without a restart, a Host that came back before the window
 * noticed). Each further failure doubles the wait, up to `FAILED_READ_RETRY_MAX_MS`.
 */
export const FAILED_READ_RETRY_MS = 5_000
export const FAILED_READ_RETRY_MAX_MS = 60_000
const FAILED_READ_BACKOFF_FACTOR = 2

/** What `retryFailedRead` reads of a query; React Query passes the query itself. */
interface FailedReadQuery {
  readonly state: Pick<QueryState, 'status' | 'error' | 'errorUpdateCount'>
}

/**
 * How many failures each query had when it last succeeded, so a read that fails again after it
 * healed waits 5 s first, not the wait its earlier failures had reached.
 */
const errorsAtLastSuccess = new WeakMap<FailedReadQuery, number>()

/**
 * A query's refetch interval. A query that polls (`interval` is a number, such as an active action
 * run, a running Workspace setup or a working agent) keeps polling at it whatever its last read
 * answered. Otherwise a failed query is read again after a backoff when waiting can heal its
 * failure (`sessionHostFailureHealsByWaiting`), and any other failure is not read again on a
 * timer: it would answer the same. A Host resync reads it again, and so does the window becoming
 * visible again where the query asks for it (`refetchFailedReadOnFocus`, or Project Actions'
 * `refetchOnWindowFocus: true`).
 */
export function retryFailedRead(query: FailedReadQuery, interval: number | false = false) {
  const { state } = query
  if (state.status !== 'error') {
    if (state.status === 'success') errorsAtLastSuccess.set(query, state.errorUpdateCount)
    return interval
  }
  if (interval !== false) return interval
  const message = state.error instanceof Error ? state.error.message : String(state.error)
  if (!sessionHostFailureHealsByWaiting(message)) return false
  const failures = state.errorUpdateCount - (errorsAtLastSuccess.get(query) ?? 0)
  return Math.min(
    FAILED_READ_RETRY_MS * FAILED_READ_BACKOFF_FACTOR ** Math.max(failures - 1, 0),
    FAILED_READ_RETRY_MAX_MS,
  )
}

/**
 * Whether a query is read again when the window becomes visible again (React Query's focus): only
 * while its last read failed, so a panel stuck on a refusal waiting cannot heal reads again when
 * the person comes back to it, and a healthy panel makes no read it did not make before. `always`
 * because a query that failed after an answer may still hold that answer, fresh by its stale time.
 */
export function refetchFailedReadOnFocus(query: { readonly state: Pick<QueryState, 'status'> }) {
  return query.state.status === 'error' ? 'always' : false
}

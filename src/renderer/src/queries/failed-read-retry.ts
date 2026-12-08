import type { QueryStatus } from '@tanstack/react-query'

/**
 * How often a panel whose read failed asks again. A Session Host that stops refuses every read;
 * when it is back, its resync reads failed queries again, and this covers the case no resync
 * follows (a drain that ended without a restart, a Host that came back before the window noticed).
 */
export const FAILED_READ_RETRY_MS = 5_000

/** A query's refetch interval: `interval` while it holds an answer, the retry while it failed. */
export function retryFailedRead(status: QueryStatus, interval: number | false = false) {
  return status === 'error' ? FAILED_READ_RETRY_MS : interval
}

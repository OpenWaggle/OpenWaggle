import type { SessionId } from '@shared/types/brand'
import type { SessionPendingReport } from '@shared/types/session-pending-report'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { sessionFollowUpQueueOptions } from './useSessionFollowUpQueue'
import { api } from '@/shared/lib/ipc'

const NO_REPORTS: readonly SessionPendingReport[] = []
/** A read the Host refused is tried again a few times, as the queue's is. */
const PENDING_REPORT_READ_RETRIES = 2

/**
 * The reports sent to a Session that no model request has read yet. The key sits under the
 * Session's Follow-up queue, so whatever reads the queue again reads these too: a report added
 * and a report delivered both publish `session-list-changed` for the Session, which re-reads its
 * queue (`useSessionHostRefresh`), and a Session Host resync re-reads every queue.
 */
export function sessionPendingReportsOptions(sessionId: SessionId | null) {
  return queryOptions({
    queryKey: [...sessionFollowUpQueueOptions(sessionId).queryKey, 'pending-reports'] as const,
    queryFn: () =>
      sessionId === null ? Promise.resolve(NO_REPORTS) : api.listSessionPendingReports(sessionId),
    enabled: sessionId !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: PENDING_REPORT_READ_RETRIES,
  })
}

/** The open Session's pending reports, oldest first; none while unread or unreadable. */
export function useSessionPendingReports(sessionId: SessionId | null) {
  const { data } = useQuery(sessionPendingReportsOptions(sessionId))
  return data ?? NO_REPORTS
}

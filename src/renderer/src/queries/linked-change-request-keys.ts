import type { SessionId } from '@shared/types/brand'

/**
 * The keys of the linked change request and change request reads queries. Apart from `query-keys.ts`
 * because only the lazy pull request surfaces read them: in that module they cost the first load
 * their bytes (performance.md).
 */
export const changeRequestQueryKeys = {
  /** Prefix of every Linked change request query; `session-change-requests-changed` refreshes them. */
  linkedChangeRequests: ['linkedChangeRequests'] as const,
  sessionLinkedChangeRequests: (sessionId: SessionId | null) =>
    ['linkedChangeRequests', 'session', sessionId] as const,
  /** Sorted ids, or null for the most recently updated Sessions. */
  linkedChangeRequestSummaries: (sessionIds: readonly SessionId[] | null) =>
    ['linkedChangeRequests', 'summaries', sessionIds] as const,
  /** Prefix of the reads of one change request by its canonical URL. */
  changeRequestReads: ['changeRequestReads'] as const,
  changeRequestChecks: (url: string) => ['changeRequestReads', url, 'checks'] as const,
  changeRequestConversation: (url: string) => ['changeRequestReads', url, 'conversation'] as const,
}

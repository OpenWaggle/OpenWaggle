import type { SessionId } from '@shared/types/brand'

/**
 * Query keys for linked issues and issue detail reads (kept out of `query-keys.ts` so the first
 * load pays zero bytes for lazy issue surfaces).
 */
export const issueQueryKeys = {
  linkedIssues: ['linkedIssues'] as const,
  sessionLinkedIssues: (sessionId: SessionId | null) =>
    ['linkedIssues', 'session', sessionId] as const,
  linkedIssueSummaries: (sessionIds: readonly SessionId[] | null) =>
    ['linkedIssues', 'summaries', sessionIds] as const,
  issueReads: ['issueReads'] as const,
  issueDetail: (url: string) => ['issueReads', url, 'detail'] as const,
}

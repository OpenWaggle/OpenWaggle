import type { SessionId } from '@shared/types/brand'
import {
  LINKED_ISSUE_SUMMARY_MAX_SESSIONS,
  type LinkedIssue,
  type LinkedIssueSummaries,
  type LinkedIssueTarget,
  type SessionLinkedIssueSummary,
} from '@shared/types/linked-issue'
import {
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { invalidateLinkedIssueSessions, useLinkedIssueEvents } from './linked-issue-events'
import { issueQueryKeys } from './linked-issue-keys'

const NO_ISSUES: readonly LinkedIssue[] = []
const NO_ROWS: ReadonlyMap<SessionId, SessionLinkedIssueSummary> = new Map()

export function sessionLinkedIssuesQueryOptions(sessionId: SessionId | null) {
  return queryOptions({
    queryKey: issueQueryKeys.sessionLinkedIssues(sessionId),
    queryFn: sessionId === null ? skipToken : () => api.listLinkedIssues(sessionId),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

const summaryIdsByList = new WeakMap<readonly SessionId[], readonly SessionId[]>()

function summaryIds(sessionIds: readonly SessionId[] | null) {
  if (sessionIds === null) return null
  const known = summaryIdsByList.get(sessionIds)
  if (known !== undefined) return known
  const ids = [...new Set(sessionIds)].slice(0, LINKED_ISSUE_SUMMARY_MAX_SESSIONS).sort()
  summaryIdsByList.set(sessionIds, ids)
  return ids
}

export function linkedIssueSummariesQueryOptions(sessionIds: readonly SessionId[] | null) {
  const ids = summaryIds(sessionIds)
  return queryOptions({
    queryKey: issueQueryKeys.linkedIssueSummaries(ids),
    queryFn: () =>
      ids === null ? api.listLinkedIssueSummaries() : api.listLinkedIssueSummaries(ids),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

function toRowMap(data: LinkedIssueSummaries) {
  return new Map<SessionId, SessionLinkedIssueSummary>(
    data.summaries.map((summary) => [summary.sessionId, summary]),
  )
}

export function useSessionLinkedIssues(sessionId: SessionId | null) {
  useLinkedIssueEvents()
  const query = useQuery(sessionLinkedIssuesQueryOptions(sessionId))
  return {
    issues: query.data ?? NO_ISSUES,
    loaded: query.isSuccess,
    error: query.isError ? ipcFailureMessage(query.error, 'Could not read linked issues.') : null,
  }
}

export function useLinkedIssueSummaries(sessionIds: readonly SessionId[] | null) {
  useLinkedIssueEvents()
  const query = useQuery({
    ...linkedIssueSummariesQueryOptions(sessionIds),
    select: toRowMap,
  })
  return {
    rows: query.data ?? NO_ROWS,
    loaded: query.isSuccess,
    failed: query.isError,
  }
}

export interface LinkedIssueCallFailure {
  readonly status: 'failed'
  readonly message: string
}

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
      await invalidateLinkedIssueSessions(queryClient, [sessionId])
    }
    return result
  } catch (error) {
    const failure: LinkedIssueCallFailure = {
      status: 'failed',
      message: ipcFailureMessage(error, fallback),
    }
    return failure
  }
}

export function useLinkedIssueActions(sessionId: SessionId) {
  const queryClient = useQueryClient()
  return {
    link: (target: LinkedIssueTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.linkIssue(sessionId, target),
        'Could not link the issue.',
      ),
    unlink: (target: LinkedIssueTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.unlinkIssue(sessionId, target),
        'Could not unlink the issue.',
      ),
    /** Starts the Session's watch of the issue, linking it first (`change-request-watch:start`). */
    startWatch: (target: LinkedIssueTarget) =>
      call(
        queryClient,
        sessionId,
        // An issue's watch has no end condition: the Host takes the argument and ignores it.
        () => api.startChangeRequestWatch(sessionId, target, 'closed'),
        'Could not watch the issue.',
      ),
    stopWatch: (target: LinkedIssueTarget) =>
      call(
        queryClient,
        sessionId,
        () => api.stopChangeRequestWatch(sessionId, target),
        'Could not stop watching the issue.',
      ),
  }
}

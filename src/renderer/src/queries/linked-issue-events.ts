import { SessionId } from '@shared/types/brand'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { issueQueryKeys } from './linked-issue-keys'

const SUMMARIES_IDS_INDEX = 2

function summariesMatch(queryKey: readonly unknown[], changed: ReadonlySet<string>) {
  if (queryKey[0] !== 'linkedIssues' || queryKey[1] !== 'summaries') return false
  const ids = queryKey[SUMMARIES_IDS_INDEX]
  if (ids === null) return true
  return Array.isArray(ids) && ids.some((id) => typeof id === 'string' && changed.has(id))
}

export async function invalidateLinkedIssueSessions(
  queryClient: QueryClient,
  sessionIds: readonly SessionId[],
) {
  const changed = new Set<string>(sessionIds)
  await Promise.all([
    ...sessionIds.map((sessionId) =>
      queryClient.invalidateQueries({ queryKey: issueQueryKeys.sessionLinkedIssues(sessionId) }),
    ),
    queryClient.invalidateQueries({
      predicate: (query) => summariesMatch(query.queryKey, changed),
    }),
  ])
}

let refCount = 0
let unsubscribe: (() => void) | null = null

function subscribeIssues(queryClient: QueryClient) {
  if (refCount === 0) {
    unsubscribe = api.onSessionHostEvent((event) => {
      if (event.payload.kind === 'session-issues-changed') {
        void invalidateLinkedIssueSessions(queryClient, [SessionId(event.payload.sessionId)])
        return
      }
      if (event.payload.kind === 'issues-changed') {
        void queryClient.invalidateQueries({
          queryKey: issueQueryKeys.issueDetail(event.payload.url),
        })
      }
    })
  }
  refCount += 1
  return () => {
    refCount -= 1
    if (refCount <= 0) {
      refCount = 0
      unsubscribe?.()
      unsubscribe = null
    }
  }
}

export function useLinkedIssueEvents() {
  const queryClient = useQueryClient()
  useEffect(() => subscribeIssues(queryClient), [queryClient])
}

import type { SessionId } from '@shared/types/brand'
import { RepositoryPath } from '@shared/types/brand'
import type { ChangeRequestListResult } from '@shared/types/git'
import type { IssuePageRow } from '@shared/types/issue-page'
import { parseChangeRequestUrl } from '@shared/utils/change-request-url'
import { queryOptions, type UseQueryResult, useQuery } from '@tanstack/react-query'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useSessionLinkedIssues } from '@/queries/linked-issues'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { changeRequestMentionItems } from '../lib/change-request-mention-items'

const MENTION_LIST_STALE_MS = 30_000
const MENTION_ISSUE_LIMIT = 20

function changeRequestMentionListQueryOptions(projectPath: string, read: boolean) {
  return queryOptions({
    queryKey: ['composer', 'change-request-mentions', projectPath],
    queryFn: () => api.listChangeRequests(RepositoryPath(projectPath)),
    staleTime: MENTION_LIST_STALE_MS,
    enabled: read,
  })
}

function issueMentionListQueryOptions(projectPath: string, read: boolean) {
  return queryOptions({
    queryKey: ['composer', 'issue-mentions', projectPath],
    queryFn: async () => {
      const empty: readonly IssuePageRow[] = []
      if (!('listHostIssues' in api)) return empty
      const page = await api.listHostIssues({
        view: 'all',
        state: 'open',
        limit: MENTION_ISSUE_LIMIT,
      })
      const allRows = page.hosts.flatMap((host) =>
        host.outcome.ok ? host.outcome.value.items : [],
      )
      const matching = allRows.filter((row) => row.projectPath === projectPath)
      return matching.length > 0 ? matching : allRows
    },
    staleTime: MENTION_LIST_STALE_MS,
    enabled: read,
  })
}

export type ChangeRequestMentionsStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'not-connected'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }

const LOADING: ChangeRequestMentionsStatus = { kind: 'loading' }
const READY: ChangeRequestMentionsStatus = { kind: 'ready' }

function failed(message: string, signedOut: boolean) {
  const status: ChangeRequestMentionsStatus = {
    kind: signedOut ? 'not-connected' : 'failed',
    message,
  }
  return status
}

function statusOf(list: UseQueryResult<ChangeRequestListResult>) {
  if (list.isPending) return LOADING
  if (list.isError) {
    return failed(ipcFailureMessage(list.error, 'Could not list the open requests.'), false)
  }
  if (list.data.ok) return READY
  const { code, message } = list.data
  return failed(message, code === 'not-authenticated' || code === 'cli-missing')
}

export function useChangeRequestMentions(
  projectPath: string,
  sessionId: SessionId | null,
  read: boolean,
) {
  const list = useQuery(changeRequestMentionListQueryOptions(projectPath, read))
  const issuesList = useQuery(issueMentionListQueryOptions(projectPath, read))
  const linked = useSessionLinkedChangeRequests(sessionId)
  const linkedIssues = useSessionLinkedIssues(sessionId)
  const listed = list.data?.ok === true ? list.data.changeRequests : []
  const items = changeRequestMentionItems(
    linked.requests,
    listed,
    linkedIssues.issues,
    issuesList.data ?? [],
  )
  const status = statusOf(list)
  const provider = items
    .map((item) => parseChangeRequestUrl(item.url)?.provider ?? null)
    .find((found) => found !== null)
  return { items, status, provider: provider ?? null }
}

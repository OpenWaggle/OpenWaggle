import type { ChangeRequestWindowReadOptions } from '@shared/types/change-request-page'
import type {
  IssueListQuery,
  IssuePageDetail,
  IssueRepositoryReadTarget,
  IssueSectionRead,
} from '@shared/types/issue-page'
import type { IssueOutcome, IssueTemplatesResult } from '@shared/types/issue-tracker'
import { type QueryClient, queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { useIssuePageEvents } from './issue-page-events'
import { issuePageKeys } from './issue-page-keys'

const ISSUE_LIST_STALE_MS = 30_000
const ISSUE_DETAIL_STALE_MS = 30_000
const ISSUE_CANDIDATES_STALE_MS = 60_000
const ISSUE_TEMPLATES_STALE_MS = 5 * 60_000
const MAX_LINKED_SESSION_KEYS = 100

let freshLists = false
const freshIssueUrls = new Set<string>()

function freshListOptions() {
  const options: readonly [ChangeRequestWindowReadOptions] | readonly [] = freshLists
    ? [{ fresh: true }]
    : []
  return options
}

function freshReadOptions(url: string) {
  const options: readonly [ChangeRequestWindowReadOptions] | readonly [] = freshIssueUrls.has(url)
    ? [{ fresh: true }]
    : []
  return options
}

/** Refreshes one issue's queries past the Host cache. */
export async function refetchIssueFresh(queryClient: QueryClient, url: string) {
  freshIssueUrls.add(url)
  try {
    await queryClient.refetchQueries({ queryKey: issuePageKeys.issueRoot(url), type: 'active' })
  } finally {
    freshIssueUrls.delete(url)
  }
}

/** Refreshes the Issues list and, when open, the selected issue past the Host cache. */
export async function refreshIssuesPage(queryClient: QueryClient, selectedUrl: string | null) {
  freshLists = true
  if (selectedUrl !== null) freshIssueUrls.add(selectedUrl)
  try {
    await Promise.all([
      queryClient.refetchQueries({ queryKey: issuePageKeys.lists, type: 'active' }),
      queryClient.refetchQueries({ queryKey: issuePageKeys.linkedSessionsRoot, type: 'active' }),
      ...(selectedUrl === null
        ? []
        : [
            queryClient.refetchQueries({
              queryKey: issuePageKeys.issueRoot(selectedUrl),
              type: 'active',
            }),
          ]),
    ])
  } finally {
    freshLists = false
    if (selectedUrl !== null) freshIssueUrls.delete(selectedUrl)
  }
}

export function useIssueList(query: IssueListQuery | null) {
  useIssuePageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.list(query ?? { view: 'assigned', state: 'open' }),
      queryFn: query === null ? skipToken : () => api.listHostIssues(query, ...freshListOptions()),
      staleTime: ISSUE_LIST_STALE_MS,
    }),
  )
  return {
    result: read.data ?? null,
    loading: read.isPending,
    refreshing: read.isFetching,
    error: read.error,
    readAt: read.dataUpdatedAt,
    refetch: () => read.refetch(),
  }
}

export function useIssueHostPage(
  query: IssueListQuery,
  host: string,
  tracker: string,
  cursor: string | null,
) {
  useIssuePageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.hostPage(query, host, tracker, cursor ?? ''),
      queryFn:
        cursor === null
          ? skipToken
          : () =>
              api.listHostIssues(
                { ...query, page: { host, tracker, cursor } },
                ...freshListOptions(),
              ),
      staleTime: ISSUE_LIST_STALE_MS,
    }),
  )
  return {
    result: read.data ?? null,
    refreshing: read.isFetching,
    error: read.error,
  }
}

function detailOutcome(read: IssueSectionRead | undefined) {
  if (read === undefined) return null
  const result: IssueOutcome<IssuePageDetail> =
    read.section === 'detail'
      ? read.outcome
      : { ok: false, code: 'unknown', message: 'Unexpected section returned for issue detail.' }
  return result
}

export function useIssueDetail(url: string) {
  useIssuePageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.section(url, 'detail'),
      queryFn: () => api.readIssue({ url }, 'detail', ...freshReadOptions(url)),
      staleTime: ISSUE_DETAIL_STALE_MS,
    }),
  )
  return {
    outcome: detailOutcome(read.data),
    loading: read.isPending,
    refreshing: read.isFetching,
    error: read.error,
    readAt: read.dataUpdatedAt,
  }
}

export function useIssueComments(url: string, cursor: string | null, enabled: boolean) {
  useIssuePageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.section(url, 'comments', cursor),
      queryFn: enabled
        ? () =>
            api.readIssue(
              { url },
              { section: 'comments', ...(cursor === null ? {} : { cursor }) },
              ...freshReadOptions(url),
            )
        : skipToken,
      staleTime: ISSUE_DETAIL_STALE_MS,
    }),
  )
  const outcome =
    read.data === undefined
      ? null
      : read.data.section === 'comments'
        ? read.data.outcome
        : ({
            ok: false,
            code: 'unknown',
            message: 'Unexpected section returned for issue comments.',
          } as const)
  return { outcome, loading: read.isPending, refreshing: read.isFetching, error: read.error }
}

export function useIssueLabelCandidates(url: string, enabled: boolean) {
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.section(url, 'label-candidates'),
      queryFn: enabled ? () => api.readIssue({ url }, 'label-candidates') : skipToken,
      staleTime: ISSUE_CANDIDATES_STALE_MS,
    }),
  )
  const outcome =
    read.data === undefined
      ? null
      : read.data.section === 'label-candidates'
        ? read.data.outcome
        : ({
            ok: false,
            code: 'unknown',
            message: 'Unexpected section returned for label candidates.',
          } as const)
  return { outcome, loading: read.isPending }
}

export function useIssueAssigneeCandidates(url: string, enabled: boolean) {
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.section(url, 'assignee-candidates'),
      queryFn: enabled ? () => api.readIssue({ url }, 'assignee-candidates') : skipToken,
      staleTime: ISSUE_CANDIDATES_STALE_MS,
    }),
  )
  const outcome =
    read.data === undefined
      ? null
      : read.data.section === 'assignee-candidates'
        ? read.data.outcome
        : ({
            ok: false,
            code: 'unknown',
            message: 'Unexpected section returned for assignee candidates.',
          } as const)
  return { outcome, loading: read.isPending }
}

export function useIssueTemplates(target: IssueRepositoryReadTarget | null) {
  const read = useQuery(
    queryOptions({
      queryKey: target === null ? ['issueTemplates', 'none'] : issuePageKeys.templates(target),
      queryFn: target === null ? skipToken : () => api.readIssueTemplates(target),
      staleTime: ISSUE_TEMPLATES_STALE_MS,
    }),
  )
  const outcome: IssueOutcome<IssueTemplatesResult> | null = read.data ?? null
  return { outcome, loading: read.isPending, error: read.error }
}

export function useIssueLinkedSessions(keys: readonly string[]) {
  const bounded = [...new Set(keys)].slice(0, MAX_LINKED_SESSION_KEYS)
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.linkedSessions(bounded),
      queryFn: bounded.length === 0 ? skipToken : () => api.readIssueLinkedSessions(bounded),
      staleTime: ISSUE_LIST_STALE_MS,
    }),
  )
  return read.data?.byKey ?? {}
}

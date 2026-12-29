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

let freshListsCount = 0
const freshIssueUrlCounts = new Map<string, number>()

function beginFreshIssueUrl(url: string) {
  freshIssueUrlCounts.set(url, (freshIssueUrlCounts.get(url) ?? 0) + 1)
}

function endFreshIssueUrl(url: string) {
  const next = (freshIssueUrlCounts.get(url) ?? 0) - 1
  if (next <= 0) freshIssueUrlCounts.delete(url)
  else freshIssueUrlCounts.set(url, next)
}

function freshListOptions() {
  const options: readonly [ChangeRequestWindowReadOptions] | readonly [] =
    freshListsCount > 0 ? [{ fresh: true }] : []
  return options
}

function freshReadOptions(url: string) {
  const options: readonly [ChangeRequestWindowReadOptions] | readonly [] =
    (freshIssueUrlCounts.get(url) ?? 0) > 0 ? [{ fresh: true }] : []
  return options
}

/** Refreshes one issue's queries past the Host cache. */
export async function refetchIssueFresh(queryClient: QueryClient, url: string) {
  beginFreshIssueUrl(url)
  try {
    await queryClient.refetchQueries({ queryKey: issuePageKeys.issueRoot(url), type: 'active' })
  } finally {
    endFreshIssueUrl(url)
  }
}

/** Refreshes the Issues list and, when open, the selected issue past the Host cache. */
export async function refreshIssuesPage(queryClient: QueryClient, selectedUrl: string | null) {
  freshListsCount += 1
  if (selectedUrl !== null) beginFreshIssueUrl(selectedUrl)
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
    freshListsCount = Math.max(0, freshListsCount - 1)
    if (selectedUrl !== null) endFreshIssueUrl(selectedUrl)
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
    refetch: () => read.refetch(),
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

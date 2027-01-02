import type { ChangeRequestWindowReadOptions } from '@shared/types/change-request-page'
import type {
  IssueListQuery,
  IssuePageDetail,
  IssueRepositoryReadTarget,
  IssueSectionName,
  IssueSectionRead,
  IssueSectionRequest,
} from '@shared/types/issue-page'
import type { IssueOutcome, IssueTemplatesResult } from '@shared/types/issue-tracker'
import { type QueryClient, queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useIssuePageEvents } from './issue-page-events'
import { assignedIssuesFigure } from './issue-figure-count'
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

const IDLE_LIST_QUERY: IssueListQuery = { view: 'assigned', state: 'open' }

/** The first page of every host for a view, a state and the filters. */
export function issueListQueryOptions(query: IssueListQuery | null) {
  return queryOptions({
    queryKey: issuePageKeys.list(query ?? IDLE_LIST_QUERY),
    queryFn: query === null ? skipToken : () => api.listHostIssues(query, ...freshListOptions()),
    staleTime: ISSUE_LIST_STALE_MS,
  })
}

/** The assigned issues the page's Assigned tab opens on, unfiltered: the figure reads the same list. */
const ASSIGNED_OPEN_QUERY: IssueListQuery = { view: 'assigned', state: 'open' }
/** The figure is read again this often while the Sidebar shows it, as issues are assigned elsewhere. */
const ISSUES_FIGURE_REFRESH_MS = 5 * 60_000

/**
 * The open issues assigned to the person on every connected host, for the Sidebar's figure and the
 * page's tab: the first page of the Assigned tab's own list, so opening the tab reads nothing
 * more. `capped` when a host holds more than its first page, which makes the number "at least".
 * Null until the first read answers.
 */
export function useAssignedIssuesFigure() {
  useIssuePageEvents()
  const read = useQuery({
    ...issueListQueryOptions(ASSIGNED_OPEN_QUERY),
    refetchInterval: ISSUES_FIGURE_REFRESH_MS,
  })
  return read.data === undefined ? null : assignedIssuesFigure(read.data)
}

export function useIssueList(query: IssueListQuery | null) {
  useIssuePageEvents()
  const read = useQuery(issueListQueryOptions(query))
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

/** Reads one issue section; an IPC rejection answers as a structured failure rather than hanging. */
export async function readIssueSection(
  url: string,
  section: IssueSectionName,
  request: IssueSectionRequest,
  useFresh = false,
) {
  try {
    return await api.readIssue({ url }, request, ...(useFresh ? freshReadOptions(url) : []))
  } catch (error) {
    const failed: IssueSectionRead = {
      section,
      outcome: {
        ok: false,
        code: 'unknown',
        message: ipcFailureMessage(error, 'Could not read this issue.'),
      },
    }
    return failed
  }
}

export function useIssueDetail(url: string) {
  useIssuePageEvents()
  const read = useQuery(
    queryOptions({
      queryKey: issuePageKeys.section(url, 'detail'),
      queryFn: () => readIssueSection(url, 'detail', 'detail', true),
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
            readIssueSection(
              url,
              'comments',
              { section: 'comments', ...(cursor === null ? {} : { cursor }) },
              true,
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
      queryFn: enabled
        ? () => readIssueSection(url, 'label-candidates', 'label-candidates')
        : skipToken,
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
      queryFn: enabled
        ? () => readIssueSection(url, 'assignee-candidates', 'assignee-candidates')
        : skipToken,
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

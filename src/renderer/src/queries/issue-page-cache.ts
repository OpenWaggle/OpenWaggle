import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type { IssueListQuery, IssuePageList } from '@shared/types/issue-page'
import type { IssueOutcome } from '@shared/types/issue-tracker'
import {
  hashKey,
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { readIssueSection } from './issue-page'
import { issuePageKeys } from './issue-page-keys'

const ISSUE_IMAGE_STALE_MS = 5 * 60_000

function subscribeIssueListCache(queryClient: QueryClient, onChange: () => void) {
  return queryClient.getQueryCache().subscribe((event) => {
    const answered = event.type === 'updated' && event.action.type === 'success'
    if (answered || event.type === 'removed') onChange()
  })
}

export interface IssuePageStartCursor {
  readonly host: string
  readonly tracker: string
  readonly cursor: string
}

/**
 * URLs from currently-opened later pages (`page 2+`) reachable from `initialCursors`, so roving
 * `tabIndex` in `IssuesList` stays on a focused/selected page-2+ row without ever pointing at an
 * unmounted page or a rotated cursor after page-1 refresh.
 */
export function useReadIssueHostPageUrls(
  query: IssueListQuery,
  initialCursors: readonly IssuePageStartCursor[],
  isPageOpen: (pageId: string) => boolean,
) {
  const queryClient = useQueryClient()
  const snapshot = () => {
    const urls: string[] = []
    for (const start of initialCursors) {
      let cursor: string | null = start.cursor
      const visited = new Set<string>()
      while (cursor !== null && !visited.has(cursor)) {
        visited.add(cursor)
        const key = issuePageKeys.hostPage(query, start.host, start.tracker, cursor)
        if (!isPageOpen(hashKey(key))) break
        const data = queryClient.getQueryData<IssuePageList>(key)
        const part = data?.hosts.find(
          (entry) => entry.host === start.host && entry.tracker === start.tracker,
        )
        if (part?.outcome.ok !== true) break
        for (const item of part.outcome.value.items) urls.push(item.url)
        cursor = part.outcome.value.nextCursor
      }
    }
    return urls.join('\n')
  }
  const text = useSyncExternalStore(
    (onChange) => subscribeIssueListCache(queryClient, onChange),
    snapshot,
  )
  return text === '' ? [] : text.split('\n')
}

/**
 * Every host seen across cached `issueList` reads, plus `currentResult` and `chosen`, so filtering
 * to one host (or encountering a temporarily disconnected host) never hides other hosts or traps
 * the user in a disabled Host filter menu.
 */
export function useKnownIssueHosts(currentResult: IssuePageList | null, chosen: string | null) {
  const queryClient = useQueryClient()
  const snapshot = () => {
    const hosts = new Set<string>()
    for (const [, data] of queryClient.getQueriesData<IssuePageList>({
      queryKey: issuePageKeys.lists,
    })) {
      if (data === undefined) continue
      for (const part of data.hosts) hosts.add(part.host)
      for (const project of data.projects) hosts.add(project.host)
    }
    if (currentResult !== null) {
      for (const part of currentResult.hosts) hosts.add(part.host)
      for (const project of currentResult.projects) hosts.add(project.host)
    }
    if (chosen !== null) hosts.add(chosen)
    return [...hosts].sort().join('\n')
  }
  const text = useSyncExternalStore(
    (onChange) => subscribeIssueListCache(queryClient, onChange),
    snapshot,
  )
  return text === '' ? [] : text.split('\n')
}

/** Reads an issue or comment image through the Host proxy so renderer CSP never fetches remote images. */
export function useIssueImage(url: string, source: string | null, subjectId: string | null) {
  const read = useQuery(
    queryOptions({
      queryKey:
        source === null
          ? ['issueReads', url, 'image', 'idle']
          : issuePageKeys.image(url, source, subjectId),
      queryFn:
        source === null
          ? skipToken
          : () => readIssueSection(url, 'image', { section: 'image', source, subjectId }),
      staleTime: ISSUE_IMAGE_STALE_MS,
    }),
  )
  const outcome: IssueOutcome<ChangeRequestImage> | null =
    read.data === undefined
      ? null
      : read.data.section === 'image'
        ? read.data.outcome
        : { ok: false, code: 'unknown', message: 'Unexpected section returned for issue image.' }
  return { outcome }
}

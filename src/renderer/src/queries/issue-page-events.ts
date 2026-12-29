import { linkedIssueIdentityFromUrl, linkedIssueKey } from '@shared/utils/issue-url'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { issuePageKeys } from './issue-page-keys'
import { sharedQuerySubscription, useSharedQuerySubscription } from './shared-query-subscription'

const LIST_REFRESH_DEBOUNCE_MS = 5000
const LINK_SHOWN_SESSION_CHANGES: ReadonlySet<string> = new Set([
  'deleted',
  'archived',
  'unarchived',
])

function issueKeyOfUrl(url: unknown) {
  if (typeof url !== 'string') return null
  const identity = linkedIssueIdentityFromUrl(url)
  return identity === null ? null : linkedIssueKey(identity)
}

function matchesChangedIssue(
  queryKey: QueryKey,
  urls: ReadonlySet<string>,
  keys: ReadonlySet<string>,
) {
  const [root, url] = queryKey
  if (root !== issuePageKeys.readsRoot[0] || typeof url !== 'string') return false
  if (urls.has(url)) return true
  const key = issueKeyOfUrl(url)
  return key !== null && keys.has(key)
}

function subscribeIssuePageEvents(queryClient: QueryClient) {
  const pendingUrls = new Set<string>()
  const pendingKeys = new Set<string>()
  let microtaskScheduled = false
  let listTimer: ReturnType<typeof setTimeout> | null = null
  let active = true

  const scheduleListRefresh = (immediate: boolean) => {
    if (immediate) {
      if (listTimer !== null) {
        clearTimeout(listTimer)
        listTimer = null
      }
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
      return
    }
    listTimer ??= setTimeout(() => {
      listTimer = null
      if (active) void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
    }, LIST_REFRESH_DEBOUNCE_MS)
  }

  const flushReads = () => {
    microtaskScheduled = false
    if (!active || (pendingUrls.size === 0 && pendingKeys.size === 0)) return
    const urls = new Set(pendingUrls)
    const keys = new Set(pendingKeys)
    pendingUrls.clear()
    pendingKeys.clear()
    void queryClient.invalidateQueries({
      predicate: (query) => matchesChangedIssue(query.queryKey, urls, keys),
    })
  }

  const stopEvents = api.onSessionHostEvent((event) => {
    const { payload } = event
    if (payload.kind === 'session-issues-changed') {
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
      return
    }
    if (payload.kind === 'session-list-changed' && LINK_SHOWN_SESSION_CHANGES.has(payload.change)) {
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
      return
    }
    if (payload.kind !== 'issues-changed') return
    pendingUrls.add(payload.url)
    pendingKeys.add(payload.key)
    scheduleListRefresh(payload.change === 'create')
    if (microtaskScheduled) return
    microtaskScheduled = true
    queueMicrotask(flushReads)
  })

  const stopResync = api.onSessionHostResyncRequired(() => {
    void queryClient.invalidateQueries({ queryKey: issuePageKeys.readsRoot })
    void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
    void queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
  })

  return () => {
    active = false
    if (listTimer !== null) clearTimeout(listTimer)
    stopEvents()
    stopResync()
    for (const queryKey of [issuePageKeys.lists, issuePageKeys.linkedSessionsRoot]) {
      void queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
    }
  }
}

const ISSUE_PAGE_EVENTS = sharedQuerySubscription(subscribeIssuePageEvents)

/** Subscribes once per QueryClient to `issues-changed` and `session-issues-changed` Host events. */
export function useIssuePageEvents() {
  useSharedQuerySubscription(ISSUE_PAGE_EVENTS)
}

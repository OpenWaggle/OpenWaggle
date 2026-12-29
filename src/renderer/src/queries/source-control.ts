import type {
  SourceControlConfigureRequest,
  SourceControlConfigureResult,
  SourceControlHostTokenRemoval,
  SourceControlHostTokenSave,
} from '@shared/types/git'
import { type QueryClient, queryOptions, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

export function sourceControlHostsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.sourceControlHosts,
    queryFn: () => api.getSourceControlHosts(),
  })
}

/** The effective Change request open destination; the Session Host resolves every level. */
export function changeRequestOpenDestinationQueryOptions(projectPath: string | null) {
  return queryOptions({
    queryKey: queryKeys.changeRequestOpenDestination(projectPath),
    queryFn: () => api.getChangeRequestOpenDestination(projectPath),
  })
}

/**
 * Pull requests page query prefixes (defined without importing the lazy page's keys file) so
 * credential or host configuration changes clear stale lists, snapshots and counts too.
 */
const CHANGE_REQUEST_PAGE_QUERY_PREFIXES = [
  ['changeRequestCachedList'],
  ['changeRequestList'],
  ['changeRequestFigure'],
] as const

function invalidateChangeRequestPageQueries(queryClient: QueryClient) {
  return CHANGE_REQUEST_PAGE_QUERY_PREFIXES.map((queryKey) =>
    queryClient.invalidateQueries({ queryKey }),
  )
}

/**
 * Applies one source-control configuration change, then refreshes everything it can change:
 * hosts, open destinations, and any open Change request inspector or Pull requests page. VCS
 * status is not a query; callers that show it refresh it themselves.
 */
export async function configureSourceControl(
  queryClient: QueryClient,
  request: SourceControlConfigureRequest,
) {
  const result = await api.configureSourceControl(request)
  if (result.ok) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.sourceControl }),
      queryClient.invalidateQueries({ queryKey: queryKeys.changeRequestPanels }),
      ...invalidateChangeRequestPageQueries(queryClient),
    ])
  }
  return result
}

/**
 * A saved token changes which credential a host uses, so the hosts list is read again, and so is
 * every open change-request panel and Pull requests list: one that showed the old credential's
 * refusal or rows reads with the new one.
 */
async function afterTokenChange(queryClient: QueryClient, result: SourceControlConfigureResult) {
  if (result.ok) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.sourceControlHosts }),
      queryClient.invalidateQueries({ queryKey: queryKeys.changeRequestPanels }),
      ...invalidateChangeRequestPageQueries(queryClient),
    ])
  }
  return result
}

/** Saves or replaces a host's token in the Session Host; the token never comes back. */
export async function saveSourceControlHostToken(
  queryClient: QueryClient,
  request: SourceControlHostTokenSave,
) {
  return afterTokenChange(queryClient, await api.saveSourceControlHostToken(request))
}

export async function removeSourceControlHostToken(
  queryClient: QueryClient,
  request: SourceControlHostTokenRemoval,
) {
  return afterTokenChange(queryClient, await api.removeSourceControlHostToken(request))
}

interface FreshnessSubscription {
  consumers: number
  stop: () => void
}

const freshnessSubscriptions = new WeakMap<QueryClient, FreshnessSubscription>()

function subscribeFreshness(queryClient: QueryClient) {
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sourceControl })
  }
  // The agent's source_control tool can change hosts and destinations during a Run, and signing
  // in happens in a terminal or browser outside the window.
  const stopRuns = api.onRunCompleted(invalidate)
  window.addEventListener('focus', invalidate)
  return () => {
    stopRuns()
    window.removeEventListener('focus', invalidate)
  }
}

/**
 * Keeps source-control hosts and open destinations fresh: they are re-read when a Run completes
 * and when the window regains focus. Consumers share one subscription per query client.
 */
export function useSourceControlQueryFreshness() {
  const queryClient = useQueryClient()
  useEffect(() => {
    const existing = freshnessSubscriptions.get(queryClient)
    if (existing) existing.consumers += 1
    else {
      freshnessSubscriptions.set(queryClient, {
        consumers: 1,
        stop: subscribeFreshness(queryClient),
      })
    }
    return () => {
      const subscription = freshnessSubscriptions.get(queryClient)
      if (!subscription) return
      subscription.consumers -= 1
      if (subscription.consumers > 0) return
      subscription.stop()
      freshnessSubscriptions.delete(queryClient)
    }
  }, [queryClient])
}

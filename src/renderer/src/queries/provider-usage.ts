import { TIME_UNIT } from '@shared/constants/time'
import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { retryFailedRead } from './failed-read-retry'

/**
 * The Session Summary's Usage section reads the provider again this often while it is shown
 * (#511, ADR 0091). The Session Host also reuses a read from the last minute, so several windows
 * or Sessions on one provider never ask it more often than that.
 */
const PROVIDER_USAGE_POLL_MS = TIME_UNIT.FIVE_MINUTES_MS
/**
 * Rows read from the latest reply's headers (an Anthropic API key) cost the Host no request, so
 * the section follows each reply this closely instead of waiting for the next poll.
 */
const PROVIDER_USAGE_REPLY_POLL_MS = TIME_UNIT.THIRTY_SECONDS_MS
/** Opening the Summary reads again when the last read is older than this. */
const PROVIDER_USAGE_STALE_MS = TIME_UNIT.ONE_MINUTE_MS

export const providerUsageQueryKeys = {
  usage: (providerId: string) => ['providerUsage', providerId] as const,
}

/**
 * The provider's usage, or null when OpenWaggle has no reader for it. The query lives only while
 * the Summary shows the section, so it polls only then.
 */
export function providerUsageQueryOptions(providerId: string) {
  return queryOptions({
    queryKey: providerUsageQueryKeys.usage(providerId),
    queryFn: () => api.getProviderUsage(providerId),
    staleTime: PROVIDER_USAGE_STALE_MS,
    refetchInterval: (query) =>
      retryFailedRead(
        query,
        query.state.data?.source === 'response-headers'
          ? PROVIDER_USAGE_REPLY_POLL_MS
          : PROVIDER_USAGE_POLL_MS,
      ),
  })
}

/** Refresh: the Host reads again unless its last read is seconds old or a cooldown holds. */
export async function refreshProviderUsage(queryClient: QueryClient, providerId: string) {
  const report = await api.getProviderUsage(providerId, { refresh: true })
  queryClient.setQueryData(providerUsageQueryKeys.usage(providerId), report)
}

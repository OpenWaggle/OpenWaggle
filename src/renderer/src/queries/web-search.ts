import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/** Settings > Web search: which services have a saved key. A key itself never comes back. */
export const webSearchQueryKeys = {
  keys: ['webSearchKeys'] as const,
}

export function webSearchKeysQueryOptions() {
  return queryOptions({
    queryKey: webSearchQueryKeys.keys,
    queryFn: () => api.listWebSearchKeys(),
  })
}

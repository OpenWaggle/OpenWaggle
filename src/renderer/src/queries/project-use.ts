import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/**
 * **Project use** (CONTEXT.md) for the new session modal's order, read again each time the modal
 * opens. Until it lands, or if the read fails, every project counts as unused and the modal lists
 * them by name.
 */
export function projectUseQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.projectUse,
    queryFn: () => api.listProjectUse(),
    staleTime: 0,
    retry: false,
  })
}

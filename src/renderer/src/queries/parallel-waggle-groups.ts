import type {
  ParallelWaggleGroupEvent,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import { type QueryClient, queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/** Every active Parallel Waggle group, newest first (`parallel-waggle:list-groups`). */
export const parallelWaggleGroupsQueryOptions = queryOptions({
  queryKey: queryKeys.parallelWaggleGroups,
  queryFn: () => api.listParallelWaggleGroups(),
})

/** Puts a published group in the list: replaced where it is, else first, since it is the newest. */
function withGroup(
  groups: readonly ParallelWaggleGroupSummary[] | undefined,
  group: ParallelWaggleGroupSummary,
) {
  const list = groups ?? []
  return list.some((candidate) => candidate.id === group.id)
    ? list.map((candidate) => (candidate.id === group.id ? group : candidate))
    : [group, ...list]
}

/** Applies what the Host published, or what a command answered, to the cached list. */
export function applyParallelWaggleGroupEvent(
  queryClient: QueryClient,
  event: ParallelWaggleGroupEvent,
) {
  queryClient.setQueryData(
    queryKeys.parallelWaggleGroups,
    (groups: ParallelWaggleGroupSummary[] | undefined) =>
      event.type === 'upserted'
        ? withGroup(groups, event.group)
        : (groups ?? []).filter((group) => group.id !== event.groupId),
  )
}

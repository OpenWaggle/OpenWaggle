import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { parallelWaggleGroupsQueryOptions } from '@/queries/parallel-waggle-groups'

const NO_GROUPS: readonly ParallelWaggleGroupSummary[] = []

/**
 * The Host's active Parallel Waggle groups (ADR 0100). The sidebar, the Overview and the member
 * strip read the one cached list, which `useParallelWaggleGroupSync` keeps current.
 */
export function useParallelWaggleGroups() {
  const query = useQuery(parallelWaggleGroupsQueryOptions)
  return { groups: query.data ?? NO_GROUPS, loaded: query.isSuccess, failed: query.isError }
}

/** One group of the list, undefined while it loads or once the group is gone. */
export function useParallelWaggleGroup(groupId: string) {
  const { groups, loaded } = useParallelWaggleGroups()
  return { group: groups.find((group) => group.id === groupId), loaded }
}

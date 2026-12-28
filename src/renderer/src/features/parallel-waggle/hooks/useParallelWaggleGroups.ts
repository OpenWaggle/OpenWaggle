import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { useSessionRemovalStore } from '@/features/sessions/state'
import { parallelWaggleGroupsQueryOptions } from '@/queries/parallel-waggle-groups'
import { useArchivingGroupsStore } from '../state/archiving-groups-store'

const NO_GROUPS: readonly ParallelWaggleGroupSummary[] = []

/**
 * The groups as the Host will have them once it answers the archives the person made: a group
 * being archived is gone, and so is a member whose Session is being archived or deleted.
 */
function withoutLeaving(
  groups: readonly ParallelWaggleGroupSummary[],
  archiving: ReadonlyMap<string, number>,
  removals: ReadonlyMap<string, number>,
) {
  if (archiving.size === 0 && removals.size === 0) return groups
  return groups
    .filter((group) => !archiving.has(String(group.id)))
    .map((group) =>
      group.members.some((member) => removals.has(String(member.sessionId)))
        ? {
            ...group,
            members: group.members.filter((member) => !removals.has(String(member.sessionId))),
          }
        : group,
    )
}

/**
 * The Host's active Parallel Waggle groups (ADR 0100). The sidebar, the Overview and the member
 * strip read the one cached list, which `useParallelWaggleGroupSync` keeps current. An archive
 * shows in it from the click (`beginGroupArchive`, `useSessionRemovalStore`).
 */
export function useParallelWaggleGroups() {
  const query = useQuery(parallelWaggleGroupsQueryOptions)
  const archiving = useArchivingGroupsStore((state) => state.archiving)
  const removals = useSessionRemovalStore((state) => state.removals)
  const groups = query.data ?? NO_GROUPS
  return {
    groups: withoutLeaving(groups, archiving, removals),
    loaded: query.isSuccess,
    failed: query.isError,
  }
}

/** One group of the list, undefined while it loads or once the group is gone. */
export function useParallelWaggleGroup(groupId: string) {
  const { groups, loaded } = useParallelWaggleGroups()
  return { group: groups.find((group) => group.id === groupId), loaded }
}

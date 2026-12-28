import type { ParallelWaggleGroupId } from '@shared/types/brand'
import { create } from 'zustand'

interface ArchivingGroupsState {
  /** Groups being archived, each with how many archives of it are still out. */
  readonly archiving: ReadonlyMap<string, number>
}

/**
 * Parallel Waggle groups the person archived whose archive the Host has not answered. The group
 * list leaves them out where it is read, not in the query cache, so a read that lands before the
 * Host commits cannot bring one back, and a refused archive only has to stop leaving it out.
 */
export const useArchivingGroupsStore = create<ArchivingGroupsState>(() => ({
  archiving: new Map(),
}))

function count(groupId: ParallelWaggleGroupId, change: number) {
  useArchivingGroupsStore.setState(({ archiving }) => {
    const next = new Map(archiving)
    const total = (next.get(String(groupId)) ?? 0) + change
    if (total > 0) next.set(String(groupId), total)
    else next.delete(String(groupId))
    return { archiving: next }
  })
}

/** Takes the group out of the list. Returns the function that ends that, once and only once. */
export function beginGroupArchive(groupId: ParallelWaggleGroupId) {
  count(groupId, 1)
  let ended = false
  return () => {
    if (ended) return
    ended = true
    count(groupId, -1)
  }
}

import type { SessionId } from '@shared/types/brand'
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

/**
 * The Sessions a member row holds, in any group and any membership (`parallel-waggle:list-held-sessions`).
 * A Session a group keeps as history is in no active group's list, and the Host refuses it Ask other
 * models all the same.
 */
export const parallelWaggleHeldSessionsQueryOptions = queryOptions({
  queryKey: queryKeys.parallelWaggleHeldSessions,
  queryFn: () => api.listHeldParallelWaggleSessions(),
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

/**
 * Applies what the Host published, or what a command answered, to the cached list. A list read
 * still in flight started before this event, so its answer may be older than the event: it is
 * cancelled, and the list is read again once the event is in the cache.
 */
export function applyParallelWaggleGroupEvent(
  queryClient: QueryClient,
  event: ParallelWaggleGroupEvent,
) {
  const queryKey = queryKeys.parallelWaggleGroups
  const refetching = queryClient.isFetching({ queryKey }) > 0
  if (refetching) void queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(queryKey, (groups: ParallelWaggleGroupSummary[] | undefined) =>
    event.type === 'upserted'
      ? withGroup(groups, event.group)
      : (groups ?? []).filter((group) => group.id !== event.groupId),
  )
  if (refetching) void queryClient.invalidateQueries({ queryKey })
  if (heldSessionsMayHaveChanged(queryClient, event)) {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.parallelWaggleHeldSessions,
      exact: true,
    })
  }
}

/**
 * Whether the held-Session ids may be out of date. A Session stays held when its group changes,
 * is kept or loses the member, so only a removed group (its rows may be gone) or a group that now
 * lists a Session the cache does not hold (a new Attempt, or a source Session that joined) moves
 * it. With nothing cached, the next read starts fresh.
 */
function heldSessionsMayHaveChanged(queryClient: QueryClient, event: ParallelWaggleGroupEvent) {
  if (event.type === 'removed') return true
  const held = queryClient.getQueryData<readonly SessionId[]>(queryKeys.parallelWaggleHeldSessions)
  if (held === undefined) return false
  const heldIds = new Set<string>(held)
  return event.group.members.some((member) => !heldIds.has(member.sessionId))
}

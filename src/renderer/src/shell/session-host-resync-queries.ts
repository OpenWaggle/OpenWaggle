import type { QueryClient } from '@tanstack/react-query'
import {
  invalidateDefaultThinkingLevel,
  reconcileQueuedRunStarts,
  sessionFollowUpQueueOptions,
} from '@/features/chat/hooks'
import { invalidateExtensionContributionsQueries } from '@/queries/extensions'
import { queryKeys } from '@/queries/query-keys'

const SESSION_QUERY_ROOT_SEGMENTS = 2

/**
 * What a Session Host resync reads again: the Host may have restarted, and the events it sent
 * in the meantime cannot be replayed.
 */
export function invalidateSessionHostResyncQueries(queryClient: QueryClient) {
  const queryKey = sessionFollowUpQueueOptions(null).queryKey.slice(0, SESSION_QUERY_ROOT_SEGMENTS)
  void queryClient.invalidateQueries({ queryKey })
  // A missed agent_start or settlement cannot be replayed: drop marks the Host reports idle.
  void reconcileQueuedRunStarts(queryClient)
  void queryClient.invalidateQueries({ queryKey: queryKeys.archivedItems })
  // A missed default change cannot be replayed either.
  void invalidateDefaultThinkingLevel(queryClient)
  void invalidateExtensionContributionsQueries(queryClient)
  // A restarted Host ended or replaced the action runs and setup the window last read.
  void queryClient.invalidateQueries({ queryKey: queryKeys.projectActions })
  // A read the stopping Host refused shows its refusal until something reads it again.
  void queryClient.invalidateQueries({ predicate: (query) => query.state.status === 'error' })
}

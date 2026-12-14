import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { sessionHiveRelationsQueryOptions } from '@/queries/session-hive-relations'
import { isLiveWorkerSummary, stuckWorkerCard } from '../lib/stuck-worker-card'

/** The Session's own summary from the renderer's catalogs, or its shown workspace's. */
function summaryOf(state: ReturnType<typeof useSessionStore.getState>, sessionId: string) {
  const own = (session: SessionSummary | null | undefined) =>
    session !== null && session !== undefined && String(session.id) === sessionId
  return (
    state.sessions.find(own) ??
    state.hiveSessions.find(own) ??
    state.archivedSessions.find(own) ??
    [state.activeWorkspace?.tree.session].find(own)
  )
}

/**
 * The stuck card for the open Session, or null. Only a Worker reads its Hive facts: the Hive
 * relations read the Summary shares, which the shared Hive subscription reads again whenever a
 * Session's state or the list changes, so the card follows the parent's Runs and the Worker's
 * Delegation (`useSessionHiveInvalidation`).
 */
export function useStuckWorker(sessionId: SessionId | null) {
  const id = sessionId === null ? null : String(sessionId)
  const isWorker = useSessionStore((state) =>
    id === null ? false : isLiveWorkerSummary(summaryOf(state, id)),
  )
  const query = useInfiniteQuery({
    ...sessionHiveRelationsQueryOptions(sessionId ?? SessionId('')),
    enabled: id !== null && isWorker,
  })
  const liveStatus = useSessionStatusStore((state) =>
    sessionId === null ? undefined : state.statuses.get(sessionId),
  )
  if (!isWorker) return null
  const current = query.data?.pages[0]?.current ?? null
  // A read for another Session is never shown here.
  if (current === null || String(current.id) !== id) return null
  return stuckWorkerCard(current, liveStatus)
}

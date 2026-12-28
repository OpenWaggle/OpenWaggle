import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { create } from 'zustand'

/** Sessions being archived or deleted, each with how many removals of it are still running. */
type SessionRemovals = ReadonlyMap<string, number>

interface SessionRemovalState {
  readonly removals: SessionRemovals
}

/**
 * Sessions the person archived or deleted whose removal the Host has not finished. Lists leave
 * them out from the click on. They are left out where rows are drawn, not taken out of the
 * catalog, so a catalog read that lands before the Host commits cannot bring a row back, and a
 * refused removal only has to stop hiding it.
 */
export const useSessionRemovalStore = create<SessionRemovalState>(() => ({ removals: new Map() }))

function countRemoval(sessionIds: readonly SessionId[], change: number) {
  useSessionRemovalStore.setState(({ removals }) => {
    const next = new Map(removals)
    for (const sessionId of sessionIds) {
      const count = (next.get(String(sessionId)) ?? 0) + change
      if (count > 0) next.set(String(sessionId), count)
      else next.delete(String(sessionId))
    }
    return { removals: next }
  })
}

/**
 * Hides a Session, with the Workers under it that this window knows, from the lists. Returns the
 * function that ends it, once lists are current.
 */
export function beginSessionRemoval(sessionIds: readonly SessionId[]) {
  countRemoval(sessionIds, 1)
  let ended = false
  return () => {
    if (ended) return
    ended = true
    countRemoval(sessionIds, -1)
  }
}

/** Whether a Session is being removed, itself or with the Session it works for (its Hive). */
function isBeingRemoved(
  session: SessionSummary,
  removals: SessionRemovals,
  byId: ReadonlyMap<string, SessionSummary>,
) {
  const visited = new Set<string>()
  let current: SessionSummary | undefined = session
  while (current && !visited.has(String(current.id))) {
    visited.add(String(current.id))
    if (removals.has(String(current.id))) return true
    // Ancestry from the retired task runner is for navigation: a removal does not follow it.
    const lineage: SessionSummary['lineage'] =
      current.lineage?.historical === true ? undefined : current.lineage
    if (removals.has(String(lineage?.hiveRootSessionId))) return true
    if (removals.has(String(lineage?.parentSessionId))) return true
    current = byId.get(String(lineage?.parentSessionId))
  }
  return false
}

/** The Sessions with no removal running: the same list when there is none. */
export function withoutRemovedSessions(
  sessions: readonly SessionSummary[],
  removals: SessionRemovals,
) {
  if (removals.size === 0) return sessions
  const byId = new Map(sessions.map((session) => [String(session.id), session]))
  return sessions.filter((session) => !isBeingRemoved(session, removals, byId))
}

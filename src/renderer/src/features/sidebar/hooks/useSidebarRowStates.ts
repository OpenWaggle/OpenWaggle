import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useMemo } from 'react'
import { useHostLostRunStore, useSessionStatusStore } from '@/features/sessions/state'
import {
  buildProjectRollUp,
  buildSidebarStateCountsFromStates,
  resolveSidebarRowState,
  resolveVisibleSessionStatus,
  type SidebarRowState,
  sessionHasInterruptedRun,
  sidebarRowStateMeta,
} from '../lib/sidebar-row-state'

/**
 * Resolve the state every listed session reports, once.
 *
 * Chips, project roll-ups and rows must agree: a chip saying "Error 1" while no row shows an
 * error is worse than showing neither. Resolving in one place and passing the map down is
 * what makes disagreement impossible.
 */
export function useSidebarRowStates(
  sessions: readonly SessionSummary[],
  interruptedSessionCount: number,
) {
  const statuses = useSessionStatusStore((s) => s.statuses)
  const completedAt = useSessionStatusStore((s) => s.completedAt)
  const lastVisitedAt = useSessionStatusStore((s) => s.lastVisitedAt)
  const lostWithHost = useHostLostRunStore((s) => s.runs)

  return useMemo(() => {
    const byId = new Map<string, SidebarRowState>()

    for (const [sessionId, status] of statuses) {
      byId.set(
        String(sessionId),
        resolveSidebarRowState({
          status: resolveVisibleSessionStatus({
            status,
            completedAt: completedAt.get(sessionId),
            lastVisitedAt: lastVisitedAt.get(sessionId),
          }),
          hasInterruptedRun: false,
        }),
      )
    }

    for (const session of sessions) {
      const id = SessionId(String(session.id))
      // The same rule a row itself uses, so a row and its project heading cannot disagree.
      const status = resolveVisibleSessionStatus({
        status: statuses.get(id) ?? 'idle',
        completedAt: completedAt.get(id),
        lastVisitedAt: lastVisitedAt.get(id),
        // A parent reads Working while its Workers run and Done below after (ADR 0065).
        ...(session.lineage === undefined ? {} : { lineage: session.lineage }),
      })

      byId.set(
        String(session.id),
        resolveSidebarRowState({
          status,
          hasInterruptedRun: sessionHasInterruptedRun(session, lostWithHost.get(id)),
        }),
      )
    }

    const stateOf = (session: SessionSummary) => byId.get(String(session.id)) ?? 'idle'

    const localChipCounts = buildSidebarStateCountsFromStates(byId.values())
    // The Host counts every Session; only the window knows a Run it lost with the Host, until a
    // Host starts again and records it. The loaded Sessions are among the Host's otherwise.
    const interruptedCount = Math.max(
      interruptedSessionCount,
      localChipCounts.find(({ state }) => state === 'interrupted')?.count ?? 0,
    )
    const chipCounts = [
      ...localChipCounts.filter(({ state }) => state !== 'interrupted'),
      ...(interruptedCount > 0 ? [{ state: 'interrupted' as const, count: interruptedCount }] : []),
    ].sort(
      (left, right) => sidebarRowStateMeta(left.state).rank - sidebarRowStateMeta(right.state).rank,
    )

    return {
      stateOf,
      stateBySessionId: byId,
      chipCounts,
      rollUpFor: (projectSessions: readonly SessionSummary[]) =>
        buildProjectRollUp(projectSessions, stateOf),
    }
  }, [sessions, statuses, completedAt, lastVisitedAt, lostWithHost, interruptedSessionCount])
}

import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useMemo } from 'react'
import { useHostLostRunStore, useSessionStatusStore } from '@/features/sessions/state'
import {
  buildProjectRollUp,
  resolveSidebarRowState,
  resolveVisibleSessionStatus,
  type SidebarRowState,
  sessionHasInterruptedRun,
} from '../lib/sidebar-row-state'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'

/**
 * Resolve the state every listed session reports, once.
 *
 * Project roll-ups and rows must agree: a pip saying "Error 1" while no row shows an error is
 * worse than showing neither. Resolving in one place and passing the map down is what makes
 * disagreement impossible.
 */
export function useSidebarRowStates(sessions: readonly SessionSummary[]) {
  const statuses = useSessionStatusStore((s) => s.statuses)
  const completedAt = useSessionStatusStore((s) => s.completedAt)
  const lastVisitedAt = useSessionStatusStore((s) => s.lastVisitedAt)
  const lostWithHost = useHostLostRunStore((s) => s.runs)
  const changeRequests = useSidebarChangeRequestStore((s) => s.rows)

  return useMemo(() => {
    const byId = new Map<string, SidebarRowState>()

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
          checksRunning: changeRequests.get(id)?.workingWhileChecksRun === true,
        }),
      )
    }

    const stateOf = (session: SessionSummary) => byId.get(String(session.id)) ?? 'idle'

    return {
      stateOf,
      rollUpFor: (projectSessions: readonly SessionSummary[]) =>
        buildProjectRollUp(projectSessions, stateOf),
    }
  }, [sessions, statuses, completedAt, lastVisitedAt, lostWithHost, changeRequests])
}

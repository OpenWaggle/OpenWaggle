import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { resolveSessionStatusPill } from '@shared/types/session-status'
import {
  CircleCheck,
  CirclePause,
  ClipboardList,
  GitCompareArrows,
  Loader2,
  MessageCircle,
  XCircle,
} from 'lucide-react'
import { useHostLostRunStore, useSessionStatusStore } from '@/features/sessions/state'
import { WaggleBeeIcon } from '@/features/waggle/components'
import {
  isAttentionState,
  isInFlightState,
  resolveSidebarRowState,
  resolveVisibleSessionStatus,
  sessionHasInterruptedRun,
  sidebarRowStateMeta,
  sidebarRowStatus,
} from '../lib/sidebar-row-state'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'

export const SESSION_STATUS_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  GitCompareArrows,
  Loader2,
  CircleCheck,
  CirclePause,
  MessageCircle,
  ClipboardList,
  XCircle,
  WaggleBee: WaggleBeeIcon,
}

/** The status this row should show, resolved by the one rule the project roll-ups also use. */
function useVisibleStatus(sessionId: SessionId, session: SessionSummary) {
  const status = useSessionStatusStore((s) => s.statuses.get(sessionId) ?? 'idle')
  const completedAt = useSessionStatusStore((s) => s.completedAt.get(sessionId))
  const lastVisitedAt = useSessionStatusStore((s) => s.lastVisitedAt.get(sessionId))

  return resolveVisibleSessionStatus({
    status,
    completedAt,
    lastVisitedAt,
    ...(session.lineage === undefined ? {} : { lineage: session.lineage }),
  })
}

/**
 * Everything a session row needs in order to draw itself.
 *
 * Tier and appearance both come from `sidebar-row-state`, which is also what the project
 * roll-ups read, so a row and its project heading cannot describe one session differently.
 */
export function useSessionRowStatus(sessionId: SessionId, session: SessionSummary) {
  // The Session's change request summary says its agent waits on running checks.
  const checksRunning = useSidebarChangeRequestStore(
    (state) => state.rows.get(sessionId)?.workingWhileChecksRun === true,
  )
  const visibleStatus = useVisibleStatus(sessionId, session)
  const phase = useSessionStatusStore((s) => s.phases.get(sessionId) ?? null)
  const runStartedAt = useSessionStatusStore((s) => s.runStartedAt.get(sessionId))
  const lastTurnDurationMs = useSessionStatusStore((s) => s.lastTurnDurationMs.get(sessionId))
  const lostWithHost = useHostLostRunStore((s) => s.runs.get(sessionId))
  const hasInterruptedRun = sessionHasInterruptedRun(session, lostWithHost)
  const state = resolveSidebarRowState({ status: visibleStatus, hasInterruptedRun, checksRunning })
  const pill = resolveSessionStatusPill(
    state === 'interrupted' ? visibleStatus : sidebarRowStatus(state),
  )
  const meta = sidebarRowStateMeta(state)
  const attentionLabel =
    state === 'awaiting-input'
      ? session.pendingInteractionKind === 'approval'
        ? 'Needs approval'
        : session.pendingInteractionKind === 'question'
          ? 'Needs answer'
          : meta.shortLabel
      : meta.shortLabel

  return {
    state,
    phase,
    runStartedAt,
    lastTurnDurationMs,
    hasInterruptedRun,
    animateClass: pill?.animateClass ?? null,
    StatusIcon: pill ? (SESSION_STATUS_ICON[pill.icon] ?? null) : null,
    isAttention: isAttentionState(state),
    isInFlight: isInFlightState(state),
    rowColorVar: meta.colorVar,
    stateLabel: attentionLabel,
    stateColorVar: meta.labelColorVar,
  }
}

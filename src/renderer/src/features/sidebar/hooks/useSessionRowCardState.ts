import type { SessionSummary } from '@shared/types/session'
import { useComposerStore } from '@/features/composer/state'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { useRunningTerminalCount } from '@/features/terminal'
import type { SidebarRowDensity } from '../constants/sidebar-layout'
import { resolveIdleCardSignal, sessionHasUnsentDraft } from '../lib/idle-card-signal'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { useSessionGitIndicator, useSessionWorktreeDiff } from './useSessionGitIndicators'

function hasFoldBlockingSessionMeta(session: SessionSummary, projectLabel: string) {
  const hasQueenWorkers = session.lineage?.role === 'queen' && session.lineage.directWorkerCount > 0
  return hasQueenWorkers || projectLabel !== '' || session.followUpEditHeldAt !== undefined
}

/**
 * Resolves a Session row's auto-fold state and (for idle 3-Zone cards) its Zone 1 idle signal
 * from a single set of store subscriptions so pop-out, terminal, and draft selectors never run twice.
 */
export function useSessionRowCardState(input: {
  readonly session: SessionSummary
  readonly isIdle: boolean
  readonly isActive: boolean
  readonly density: SidebarRowDensity
  readonly projectLabel: string
  readonly hasPinnedShortcut: boolean
  readonly showWorkerParent: boolean
  readonly workerAttention: QueenWorkerAttention
}) {
  const autoFold = useSidebarViewStore((state) => state.rowDisplayPrefs.autoFoldQuietIdle)
  const isPoppedOut = useIsSessionPoppedOut(input.session.id)
  const terminalCount = useRunningTerminalCount(String(input.session.id))
  const hasUnsentDraft = useComposerStore(
    (state) => !input.isActive && sessionHasUnsentDraft(state, String(input.session.id)),
  )
  const { muted } = useSessionNotificationMute(String(input.session.id))
  const gitIndicator = useSessionGitIndicator(input.session)
  const worktreeDiff = useSessionWorktreeDiff(input.session)
  const hasChangeRequest = useSidebarChangeRequestStore(
    (state) => state.rows.has(input.session.id) || state.linked?.has(input.session.id) === true,
  )

  const keepExpanded = [
    input.density === 'oneline',
    !autoFold,
    !input.isIdle,
    input.isActive,
    isPoppedOut,
    hasUnsentDraft,
    muted,
    input.hasPinnedShortcut,
    input.showWorkerParent,
    hasChangeRequest,
    gitIndicator.label !== '',
    worktreeDiff !== null,
    terminalCount > 0,
    hasFoldBlockingSessionMeta(input.session, input.projectLabel),
  ].some(Boolean)

  const foldedIdle = !keepExpanded
  const idleSignal =
    input.density === 'card' && !foldedIdle && input.isIdle
      ? resolveIdleCardSignal({
          session: input.session,
          workerAttention: input.workerAttention,
          poppedOut: isPoppedOut,
          hasUnsentDraft,
          terminalCount,
        })
      : null

  return { foldedIdle, idleSignal, hasUnsentDraft }
}

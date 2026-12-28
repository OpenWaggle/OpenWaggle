import { runningWorkerCount } from '@shared/domain/running-workers'
import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import type { SidebarRowState } from './sidebar-row-state'
import type { QueenWorkerAttention } from './worker-attention'

export interface MergedCleanupEligibilityInput {
  readonly session: SessionSummary
  readonly rowState: SidebarRowState
  readonly changeRequestRow: SessionChangeRequestRow | undefined
  readonly isPinned: boolean
  readonly workerAttention: QueenWorkerAttention
  readonly isActiveSession: boolean
  /**
   * True when the currently open Session is a Worker in this Queen's Hive (archiving the Queen
   * cascades to every Worker under it, so automatic archiving must not sweep it out from under
   * the user).
   */
  readonly isActiveHiveRoot?: boolean
  /**
   * True when this Session (or a Worker under this Queen) is currently open in a pop-out window.
   * Archiving closes the pop-out as discarded and drops unsent drafts, so auto-archive excludes it.
   */
  readonly isPoppedOutSession?: boolean
  /** Automatic archiving additionally excludes the currently open Session (ADR 0093). */
  readonly forAutoArchive: boolean
}

/**
 * Strict eligibility guardrails for merged change-request cleanup & opt-in auto-archive
 * (ADR 0093, 2026-12-27 amendment):
 * 1. Primary linked change request is `merged` and no other linked request is `open` or `draft`.
 * 2. Session row state is `idle` (not running, awaiting input, interrupted, error, or unseen Done).
 * 3. Session is not pinned.
 * 4. Session has no running Workers and no Workers that need you.
 * 5. For automatic archiving, Session is not the currently open Session.
 */
export function isSessionEligibleForMergedCleanup(input: MergedCleanupEligibilityInput) {
  const { session, rowState, changeRequestRow, isPinned, workerAttention } = input
  if (session.archived === true) return false
  if (isPinned) return false
  if (rowState !== 'idle') return false
  if (
    input.forAutoArchive &&
    (input.isActiveSession || input.isActiveHiveRoot === true || input.isPoppedOutSession === true)
  ) {
    return false
  }
  if (workerAttention.needYou > 0) return false
  if (session.lineage !== undefined && runningWorkerCount(session.lineage) > 0) return false
  if (changeRequestRow === undefined) return false
  if (changeRequestRow.main.state !== 'merged') return false
  const hasOpenOrDraft = changeRequestRow.requests.some(
    (request) => request.state === 'open' || request.state === 'draft',
  )
  return !hasOpenOrDraft
}

export function eligibleMergedCleanupSessions(input: {
  readonly sessions: readonly SessionSummary[]
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly changeRequestRows: ReadonlyMap<SessionId, SessionChangeRequestRow>
  readonly pinnedSessionIds: ReadonlySet<string>
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly activeSessionId: string | null
  readonly activeHiveRootId?: string | null
  readonly poppedOutSessionId?: string | null
  readonly poppedOutHiveRootId?: string | null
  readonly forAutoArchive: boolean
}) {
  return input.sessions.filter((session) => {
    const id = String(session.id)
    const isPoppedOut =
      (input.poppedOutSessionId !== undefined &&
        input.poppedOutSessionId !== null &&
        input.poppedOutSessionId === id) ||
      (input.poppedOutHiveRootId !== undefined &&
        input.poppedOutHiveRootId !== null &&
        input.poppedOutHiveRootId === id)
    return isSessionEligibleForMergedCleanup({
      session,
      rowState: input.stateOf(session),
      changeRequestRow: input.changeRequestRows.get(session.id),
      isPinned: input.pinnedSessionIds.has(id),
      workerAttention: input.workerAttentionOf(id),
      isActiveSession: input.activeSessionId === id,
      isActiveHiveRoot:
        input.activeHiveRootId !== undefined &&
        input.activeHiveRootId !== null &&
        input.activeHiveRootId === id,
      isPoppedOutSession: isPoppedOut,
      forAutoArchive: input.forAutoArchive,
    })
  })
}

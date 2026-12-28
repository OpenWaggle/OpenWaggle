import type { SessionSummary } from '@shared/types/session'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { NOTIFICATION_MUTED_LABEL } from '@/features/desktop-notifications/components'
import { useScheduledTaskLaunchedBy } from '@/features/scheduled-tasks'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { useRunningTerminalCount } from '@/features/terminal'
import { sessionLineagePresentation } from '../lib/session-lineage'
import { buildSessionProvenance, describeSessionRow } from '../lib/session-provenance'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { useSessionGitBranch, useSessionGitIndicator } from './useSessionGitIndicators'
import { useSessionWithPendingBranches } from './useSessionWithPendingBranches'

/** What the row's status hook says, as far as the description reads it. */
interface SessionRowDescribedStatus {
  readonly stateLabel: string | null
  readonly hasInterruptedRun: boolean
  readonly isInFlight: boolean
  readonly phase: string | null
}

/** The second line's words, in its order, for a row drawn on one line. */
function useLineTwoDetails(
  session: SessionSummary,
  status: SessionRowDescribedStatus,
  lineTwo: { readonly workerAttention: QueenWorkerAttention } | null,
) {
  const poppedOut = useIsSessionPoppedOut(session.id)
  const { muted } = useSessionNotificationMute(String(session.id))
  if (lineTwo === null) return []
  const { needYou, waiting } = lineTwo.workerAttention
  const isQueen = session.lineage?.role === 'queen'
  return [
    poppedOut ? 'Popped out' : null,
    session.followUpEditHeldAt === undefined ? null : 'Waiting on your edit',
    status.isInFlight ? status.phase : null,
    isQueen && needYou > 0 ? `${needYou} ${needYou === 1 ? 'needs' : 'need'} you` : null,
    isQueen && waiting > 0 ? `${waiting} waiting for ${session.title}` : null,
    muted ? NOTIFICATION_MUTED_LABEL : null,
  ]
}

/**
 * One description for a session row: its hover title, and on a one-line row the accessible
 * description of its title control.
 *
 * Built from the same facts the row's icons carry, because the stretched click target makes a
 * title on any inner element unreachable: a pseudo-element is hit-tested as part of the element
 * that owns it, so pointer events anywhere in the row resolve to the title control. On a two-line
 * row screen readers still read each icon's own aria-label; a one-line row draws none of them, so
 * `lineTwo` adds what its second line would have said in words.
 */
export function useSessionRowDescription(input: {
  readonly session: SessionSummary
  readonly projectLabel: string
  readonly status: SessionRowDescribedStatus
  /**
   * The row is one line: describe its second line too, a Queen's Workers included. `null` for a
   * two-line row, which shows them.
   */
  readonly lineTwo: { readonly workerAttention: QueenWorkerAttention } | null
}) {
  const gitBranch = useSessionGitBranch(input.session)
  const gitIndicator = useSessionGitIndicator(input.session)
  const terminalCount = useRunningTerminalCount(String(input.session.id))
  const scheduledTaskName = useScheduledTaskLaunchedBy(String(input.session.id))
  const details = useLineTwoDetails(input.session, input.status, input.lineTwo)
  const indicators = buildSessionProvenance({
    session: useSessionWithPendingBranches(input.session),
    gitBranch,
    terminalCount,
    scheduledTaskName,
  })

  return describeSessionRow({
    indicators,
    lineageDescription: sessionLineagePresentation(input.session)?.title ?? null,
    projectLabel: input.projectLabel,
    stateLabel: input.status.stateLabel,
    details,
    gitDivergence: gitIndicator.label === '' ? null : gitIndicator.description,
    hasInterruptedRun: input.status.hasInterruptedRun,
  })
}

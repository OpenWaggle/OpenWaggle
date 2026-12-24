import { runningWorkerCount } from '@shared/domain/running-workers'
import type { SessionLineageSummary, SessionSummary } from '@shared/types/session'
import { type HostLostRun, hostLostRunShown } from '@/features/sessions/lib'
import {
  IDLE_ROW_COLOR_VAR,
  INTERRUPTED_RUN_PILL,
  resolveSessionStatusPill,
  type SessionStatus,
  TERMINAL_STATUSES,
} from '@shared/types/session-status'

/**
 * What a sidebar row reports, which is a session's status plus one thing status cannot say.
 *
 * `interrupted` is not a `SessionStatus`: an interrupted run is recorded per conversation
 * branch, so a session can carry it under any status. The sidebar still has to rank it
 * against the others, because a run that stopped partway needs a human more than a run that
 * is merely busy.
 *
 * `checks-running` is not one either: the Session's agent is idle, but it watches a linked change
 * request whose checks still run, and the watch will wake it (glossary: Change request watch). It
 * reads as working, with its own words.
 */
export type SidebarRowState = SessionStatus | 'interrupted' | 'checks-running'

/** How loudly a state reads. One tier needs a human, one is in flight, one is quiet. */
export type SidebarRowTier = 'attention' | 'in-flight' | 'quiet'

interface SidebarRowStateMeta {
  /** Lower wins when one row could report several states. Copied from T3Code's resolver. */
  readonly rank: number
  readonly tier: SidebarRowTier
  /** One word for the row's second line, so state is never colour alone. Empty for idle. */
  readonly shortLabel: string
  /** Full wording for roll-up pips and accessible names. */
  readonly label: string
  readonly colorVar: string
  readonly labelColorVar: string
}

const WORKING_COLOR_VAR = 'var(--color-progress)'

const IDLE_META: SidebarRowStateMeta = {
  rank: 9,
  tier: 'quiet',
  shortLabel: '',
  label: 'Idle',
  colorVar: IDLE_ROW_COLOR_VAR,
  labelColorVar: IDLE_ROW_COLOR_VAR,
}

/**
 * Ranked, and the ranking is the design.
 *
 * Awaiting input outranks a failure because a question blocks progress until answered, a
 * failure is already over. Both outrank anything in flight. `completed` sits above `idle`
 * because "finished while you were away" is news; once seen, the row resolves to idle.
 */
const ROW_STATE_META: Record<SidebarRowState, SidebarRowStateMeta> = {
  'awaiting-input': {
    rank: 0,
    tier: 'attention',
    shortLabel: 'Input',
    label: 'Needs your input',
    colorVar: 'var(--color-info)',
    labelColorVar: 'var(--color-info-text)',
  },
  interrupted: {
    rank: 1,
    tier: 'attention',
    shortLabel: INTERRUPTED_RUN_PILL.shortLabel,
    label: 'Run interrupted, resumable',
    colorVar: INTERRUPTED_RUN_PILL.colorVar,
    labelColorVar: INTERRUPTED_RUN_PILL.labelColorVar,
  },
  error: {
    rank: 2,
    tier: 'attention',
    shortLabel: 'Error',
    label: 'Run failed',
    colorVar: 'var(--color-error)',
    labelColorVar: 'var(--color-error-text)',
  },
  working: {
    rank: 3,
    tier: 'in-flight',
    shortLabel: 'Working',
    label: 'Working',
    colorVar: WORKING_COLOR_VAR,
    labelColorVar: WORKING_COLOR_VAR,
  },
  'checks-running': {
    rank: 4,
    tier: 'in-flight',
    shortLabel: 'Checks running',
    label: 'Working while checks run',
    colorVar: WORKING_COLOR_VAR,
    labelColorVar: WORKING_COLOR_VAR,
  },
  connecting: {
    rank: 5,
    tier: 'in-flight',
    shortLabel: 'Connecting',
    label: 'Connecting',
    colorVar: 'var(--color-progress)',
    labelColorVar: 'var(--color-progress)',
  },
  'waggle-running': {
    rank: 6,
    tier: 'in-flight',
    shortLabel: 'Waggle',
    label: 'Waggle review running',
    colorVar: 'var(--color-accent)',
    labelColorVar: 'var(--color-accent)',
  },
  completed: {
    rank: 7,
    tier: 'quiet',
    shortLabel: 'Done',
    label: 'Finished while you were away',
    colorVar: 'var(--color-success)',
    labelColorVar: 'var(--color-success)',
  },
  idle: IDLE_META,
}

export function sidebarRowStateMeta(state: SidebarRowState) {
  return ROW_STATE_META[state]
}

/**
 * The one tier authority.
 *
 * A row used to resolve its own tier from a second table, which disagreed with this one about
 * `waggle-running`: the row treated it as quiet, so a Waggle run never receded and never showed
 * its phase, while the project heading counted it as in flight. A heading and a row describing the
 * same session differently is the exact failure two tables guarantee eventually.
 */
export function isAttentionState(state: SidebarRowState) {
  return ROW_STATE_META[state].tier === 'attention'
}

export function isInFlightState(state: SidebarRowState) {
  return ROW_STATE_META[state].tier === 'in-flight'
}

/** The icon name for a state, reusing the status pill's icon and warning for interruption. */
export function sidebarRowStateIcon(state: SidebarRowState) {
  if (state === 'interrupted') return 'AlertTriangle'
  return resolveSessionStatusPill(sidebarRowStatus(state))?.icon ?? null
}

/** The status whose pill a row state draws: checks running draws the working one. */
export function sidebarRowStatus(state: Exclude<SidebarRowState, 'interrupted'>) {
  const status: SessionStatus = state === 'checks-running' ? 'working' : state
  return status
}

/**
 * The single state a row reports.
 *
 * An interruption wins over the session's own status, because the row has one glyph and one
 * word and they should describe the thing that needs a person. Checks running (`checksRunning`,
 * the summary's `workingWhileChecksRun`) replaces only an idle status: a question, an approval, an
 * error, a Run in flight or a finish the person has not seen always shows as itself.
 */
export function resolveSidebarRowState(input: {
  readonly status: SessionStatus
  readonly hasInterruptedRun: boolean
  readonly checksRunning?: boolean
}) {
  if (input.hasInterruptedRun) return 'interrupted'
  const state: SidebarRowState =
    input.status === 'idle' && input.checksRunning === true ? 'checks-running' : input.status
  return state
}

/**
 * True when any of a session's conversation branches holds an interrupted run, or the window
 * settled its Run because the Session Host exited (`lostWithHost`) and the Host has no newer record.
 */
export function sessionHasInterruptedRun(session: SessionSummary, lostWithHost?: HostLostRun) {
  if (hostLostRunShown(lostWithHost, session.latestRun)) return true
  if (session.branches?.some((branch) => branch.interruptedRun)) return true
  const status = session.latestRun?.status
  return (
    status === 'interrupted' ||
    status === 'interrupted-by-host-loss' ||
    status === 'interrupted-by-interaction-timeout'
  )
}

export interface SidebarStateCount {
  readonly state: SidebarRowState
  readonly count: number
}

/**
 * A project's roll-up: one counted pip per state its listed sessions report, ranked.
 *
 * A heading exists to answer "is there anything in here for me" while the project is collapsed.
 * Idle says nothing and gets no pip. Done counts: with no State chips (ADR 0093, amended
 * 2026-12-22), the pip is how a finished session in a collapsed project is found. Callers pass only the rows the sidebar lists, so a
 * Worker left to the Hive panel never counts here.
 */
export function buildProjectRollUp(
  sessions: readonly SessionSummary[],
  stateOf: (session: SessionSummary) => SidebarRowState,
) {
  const counts = new Map<SidebarRowState, number>()
  for (const session of sessions) {
    if (session.archived === true) continue
    const state = stateOf(session)
    if (state === 'idle') continue
    counts.set(state, (counts.get(state) ?? 0) + 1)
  }
  const rollUp: readonly SidebarStateCount[] = [...counts.entries()]
    .map(([state, count]) => ({ state, count }))
    .sort((a, b) => ROW_STATE_META[a.state].rank - ROW_STATE_META[b.state].rank)
  return rollUp
}

/**
 * The status a row should show, which is not always the status the store holds.
 *
 * A finished run the user has already seen reads as idle. Without that, a completed session keeps
 * its tick forever and the tick stops meaning "this finished while you were away".
 *
 * One function because the rule was written twice, once in the hook a row uses and once in the hook
 * the roll-ups use. They agreed only because two copies happened to match, so a row and
 * its own project heading were one edit away from describing the same session differently.
 */
export function resolveVisibleSessionStatus(input: {
  readonly status: SessionStatus
  readonly completedAt: number | undefined
  readonly lastVisitedAt: number | undefined
  /** A parent's Workers, from its Host summary (ADR 0065); absent for a Session without any. */
  readonly lineage?: SessionLineageSummary
}) {
  const seen =
    TERMINAL_STATUSES.has(input.status) &&
    input.completedAt !== undefined &&
    input.lastVisitedAt !== undefined &&
    input.completedAt <= input.lastVisitedAt

  return resolveParentStatus(seen ? 'idle' : input.status, input.lineage, input.lastVisitedAt)
}

/**
 * A parent's row follows its Workers (ADR 0065). Its own attention or in-flight status wins,
 * because it describes the Session the person would open. Otherwise it reads Working while any
 * Worker below it runs, and Done below once the last Run there ended after the person last
 * visited it. A failed last Worker Run still reads Done: that Worker reaches the person through
 * Needs you or waits for its parent, and turning the parent red would say the parent failed.
 */
function resolveParentStatus(
  own: SessionStatus,
  lineage: SessionLineageSummary | undefined,
  lastVisitedAt: number | undefined,
) {
  if (lineage === undefined || ROW_STATE_META[own].tier !== 'quiet') return own
  if (runningWorkerCount(lineage) > 0) {
    const status: SessionStatus = 'working'
    return status
  }
  const endedAt = lineage.workersLastRunEndedAt
  if (endedAt !== undefined && endedAt > (lastVisitedAt ?? Number.NEGATIVE_INFINITY)) {
    const status: SessionStatus = 'completed'
    return status
  }
  return own
}

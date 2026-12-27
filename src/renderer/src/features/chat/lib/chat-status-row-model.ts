import { TIME_UNIT } from '@shared/constants/time'
import type { StreamingPhaseState } from '../hooks/useStreamingPhase'
import type { AgentCompactionStatus } from './compaction-lifecycle'
import type { ChatRow, RetryWait } from './types-chat-row'

/** What the Run's Pi extensions say they are doing (`extension-status-store`). */
export interface ExtensionStatusRowInput {
  readonly statuses: readonly { readonly key: string; readonly text: string }[]
  readonly workingMessage?: string
}

/** Generic labels an extension's working message replaces, as Pi's TUI replaces its loader text. */
const WORKING_MESSAGE_LABELS: ReadonlySet<string> = new Set(['Thinking', 'Finishing'])

interface StatusRowInput {
  readonly phase: StreamingPhaseState
  readonly isLoading: boolean
  /** The agent ended the Run and the Host is still settling it (see `run-finishing-store`). */
  readonly isFinishing?: boolean
  readonly error: Error | undefined
  readonly lastUserMessage: string | null
  readonly dismissedError: string | null
  readonly sessionId: string | null
  readonly compactionStatus?: AgentCompactionStatus | null
  /**
   * A new Session's first message was sent and nothing has reported back yet: no launch step, no
   * run. The Host may be creating the Session or building the runtime; say so instead of nothing.
   */
  readonly awaitingFirstRun?: boolean
  readonly extensionStatus?: ExtensionStatusRowInput
  /** A usage-limit pause waits for the person: no "Thinking" under its card (ADR 0092). */
  readonly pausedForPerson?: boolean
}

/**
 * The Run's status row says what its extensions report: the working message in place of a generic
 * label, and each status line under it. That is how a slow `agent_before_settle` check shows why the
 * Run is still finishing.
 */
function withExtensionStatus(rows: ChatRow[], from: number, status: ExtensionStatusRowInput) {
  const index = rows.findIndex(
    (row, rowIndex) => rowIndex >= from && row.type === 'phase-indicator',
  )
  const row = rows[index]
  if (row?.type !== 'phase-indicator') return
  const label =
    status.workingMessage !== undefined && WORKING_MESSAGE_LABELS.has(row.label)
      ? status.workingMessage
      : row.label
  rows[index] = {
    ...row,
    label,
    ...(status.statuses.length > 0 ? { details: status.statuses } : {}),
  }
}

const DAY_MS = 86_400_000
/** From this many days on, a weekday alone could mean this week, so the date is named too. */
const DAYS_A_WEEKDAY_NAMES = 7

/**
 * The clock time a usage-limit wait retries at, with the day when it is not today and the date from
 * a week on: "14:32", "Mon 14:32", "Mon 4 Jan, 14:32". The same text as `formatUsageLimitReset`
 * (`desktop-notification-copy.ts`), written out because that module is not in the first load (a
 * test pins the two together).
 */
export function usageLimitRetryTime(at: number, now: number) {
  const retry = new Date(at)
  const days = Math.round(
    (retry.setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY_MS,
  )
  const dated = Math.abs(days) >= DAYS_A_WEEKDAY_NAMES ? ('short' as const) : undefined
  return new Date(at).toLocaleString([], {
    weekday: days === 0 ? undefined : 'short',
    day: dated && 'numeric',
    month: dated,
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** What is left of a wait at `now`, in whole seconds: never more than its delay, whatever the clocks say. */
function secondsLeft(wait: RetryWait, now: number) {
  const left = Math.min(wait.delayMs, Math.max(0, wait.endsAt - now))
  return Math.ceil(left / TIME_UNIT.MILLISECONDS_PER_SECOND)
}

/** A wait in minutes once it is a minute or more ("7 min 40 s"), else in seconds ("23 s"). */
function waitDuration(seconds: number) {
  if (seconds < TIME_UNIT.SECONDS_PER_MINUTE) return `${String(seconds)} s`
  const minutes = Math.floor(seconds / TIME_UNIT.SECONDS_PER_MINUTE)
  const rest = seconds % TIME_UNIT.SECONDS_PER_MINUTE
  return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`
}

/**
 * A retry's status text at `now`: Pi's own retry, a provider's rate-limit wait (#511), or a
 * usage-limit reset. The row re-reads it every second, so a wait counts down to its end; once the
 * wait is over the retried request is on its way, and the text drops the time.
 */
export function retryStatusLabel(wait: RetryWait, now = Date.now()) {
  // A wait the person chose for a usage limit to reset (ADR 0092) can last hours: it names the clock time.
  if (wait.retriesAt !== undefined) {
    return `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(wait.retriesAt, now)}…`
  }
  const seconds = secondsLeft(wait, now)
  if (wait.rateLimitedBy !== undefined) {
    // Attempt 0: another Run on the connection was told to wait, and this one waits with it.
    const action = wait.attempt > 0 ? 'retrying' : 'continuing'
    const left = seconds > 0 ? ` in ${waitDuration(seconds)}` : ''
    return `Rate limited by ${wait.rateLimitedBy}, ${action}${left}…`
  }
  // Pi's own retry, as Pi's TUI writes it ("in 2s").
  const duration =
    seconds < TIME_UNIT.SECONDS_PER_MINUTE ? `${String(seconds)}s` : waitDuration(seconds)
  const left = seconds > 0 ? ` in ${duration}` : ''
  return `Retrying (${String(wait.attempt)}/${String(wait.maxAttempts)})${left}…`
}

// The phase the Run reports, else "Thinking" while it runs, unless it waits for the person.
function appendWorkingRow(rows: ChatRow[], input: StatusRowInput) {
  const { current } = input.phase
  if (current) {
    rows.push({ type: 'phase-indicator', label: current.label, elapsedMs: current.elapsedMs })
    return
  }
  if (!input.isLoading || input.pausedForPerson) return
  rows.push({ type: 'phase-indicator', label: 'Thinking', elapsedMs: input.phase.totalElapsedMs })
}

// A failed Run shows its error while it settles; a clean one says it is being wrapped up.
function appendFinishingRow(rows: ChatRow[], input: StatusRowInput) {
  if (!input.isFinishing || input.phase.current || input.isLoading || input.error) return
  rows.push({ type: 'phase-indicator', label: 'Finishing', elapsedMs: 0 })
}

export function appendStatusRows(rows: ChatRow[], input: StatusRowInput) {
  const from = rows.length
  appendRunStatusRows(rows, input)
  if (input.extensionStatus) withExtensionStatus(rows, from, input.extensionStatus)
}

function appendRunStatusRows(rows: ChatRow[], input: StatusRowInput) {
  if (input.compactionStatus?.type === 'retrying') {
    const { attempt, maxAttempts, delayMs, endsAt, rateLimitedBy, retriesAt } =
      input.compactionStatus
    const wait = {
      attempt,
      maxAttempts,
      delayMs,
      endsAt,
      ...(rateLimitedBy === undefined ? {} : { rateLimitedBy }),
      ...(retriesAt === undefined ? {} : { retriesAt }),
    }
    rows.push({ type: 'retry-status', attempt, wait })
    return
  }
  if (input.compactionStatus?.type === 'compacting') return
  appendWorkingRow(rows, input)
  appendFinishingRow(rows, input)
  if (!input.phase.current && !input.isLoading && !input.error && input.awaitingFirstRun) {
    rows.push({ type: 'phase-indicator', label: 'Starting session', elapsedMs: 0 })
  }
  if (input.error && !input.isLoading) {
    rows.push({
      type: 'error',
      error: input.error,
      lastUserMessage: input.lastUserMessage,
      dismissedError: input.dismissedError,
      sessionId: input.sessionId,
    })
  }
}

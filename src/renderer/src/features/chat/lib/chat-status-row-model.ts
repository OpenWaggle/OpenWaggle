import { TIME_UNIT } from '@shared/constants/time'
import type { StreamingPhaseState } from '../hooks/useStreamingPhase'
import type { AgentCompactionStatus } from './compaction-lifecycle'
import type { ChatRow } from './types-chat-row'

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

/**
 * The clock time a usage-limit wait retries at, with the day when it is not today: "14:32", or
 * "Mon 14:32". The same text as `formatUsageLimitReset` (`desktop-notification-copy.ts`), written
 * out because that module is not in the first load (a test pins the two together).
 */
export function usageLimitRetryTime(at: number, now: number) {
  const retry = new Date(at)
  const today = retry.toDateString() === new Date(now).toDateString()
  return retry.toLocaleTimeString([], {
    weekday: today ? undefined : 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** A retry's status text: Pi's own retry, a provider's rate-limit wait (#511), or a usage-limit reset. */
export function retryStatusLabel(
  row: {
    readonly attempt: number
    readonly maxAttempts: number
    readonly delayMs: number
    readonly rateLimitedBy?: string
    readonly retriesAt?: number
  },
  now = Date.now(),
) {
  const seconds = Math.ceil(row.delayMs / TIME_UNIT.MILLISECONDS_PER_SECOND)
  if (row.rateLimitedBy !== undefined) {
    // Attempt 0: another Run on the connection was told to wait, and this one waits with it.
    const action = row.attempt > 0 ? 'retrying in' : 'continuing in'
    return `Rate limited by ${row.rateLimitedBy}, ${action} ${String(seconds)} s…`
  }
  // A wait the person chose for a usage limit to reset (ADR 0092). The row does not tick, so it
  // names the clock time.
  if (row.retriesAt !== undefined) {
    return `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(row.retriesAt, now)}…`
  }
  return `Retrying (${String(row.attempt)}/${String(row.maxAttempts)}) in ${String(seconds)}s…`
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
    const { attempt } = input.compactionStatus
    rows.push({ type: 'retry-status', attempt, label: retryStatusLabel(input.compactionStatus) })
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

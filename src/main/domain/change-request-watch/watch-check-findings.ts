import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import type { WatchChange, WatchState, WaitingCheckEntry } from './watch-model'
import type { WatchCheck, WatchObservation } from './watch-observation'
import { oneLine, oneLineOrNull, oneLineUrl } from './watch-text'

/*
 * What one read's checks tell a watch (glossary: Change request watch): a check that failed, the
 * required checks all passing, a check that waits on a person, and no checks on a head. It reports
 * each once per head. A check that waits on a person (`ChangeRequestCheck.waitingOn`: a reviewer
 * of a deployment environment, a maintainer's approval of a workflow run) is pending but not
 * running: it neither keeps a watch until checks going nor counts as a failure, and the wake names
 * it once per head.
 */

/** A log tail kept for the message, in characters. */
const MAX_STORED_LOG = 6000
/** Reads in a row of one head that found no checks, after which a watch until checks ends. */
export const WATCH_MAX_CHECKLESS_READS = 4

const PASSING: ReadonlySet<string> = new Set(['passed', 'skipped'])
const FAILING: ReadonlySet<string> = new Set(['failed', 'cancelled'])

/** The checks whose passing counts: those the host marks required, or all when it marks none. */
function requiredChecks(checks: readonly WatchCheck[]) {
  const marked = checks.filter((check) => check.required === true)
  return marked.length > 0 ? marked : checks
}

/** A failed check as the message reports it, with its log tail bounded. */
function failedCheckChange(check: WatchCheck, observation: WatchObservation) {
  const log = observation.logs.get(check.id)
  const text = log?.log ?? null
  const cut = text !== null && text.length > MAX_STORED_LOG
  const change: WatchChange = {
    kind: 'check-failed',
    name: oneLine(check.name),
    url: oneLineUrl(check.url),
    headCommit: observation.headCommit,
    log: text === null ? null : text.slice(-MAX_STORED_LOG),
    logTruncated: (log?.truncated ?? false) || cut,
    logDetail: log?.detail ?? null,
  }
  return change
}

/** What the head's state says before this read: failures, waits and a pass reported. */
function reportedOnHead(state: WatchState | null, head: string | null) {
  const sameHead = state?.headCommit === head
  return {
    failures: new Set(sameHead ? (state?.reportedFailures ?? []) : []),
    waits: new Set(sameHead ? (state?.reportedWaits ?? []) : []),
    passedHead: sameHead ? (state?.passedHead ?? null) : null,
  }
}

/** Whether every required check passed, as far as the host listed them. */
function requiredPassed(observation: WatchObservation, checks: readonly WatchCheck[]) {
  const required = requiredChecks(checks)
  const passed =
    required.length > 0 &&
    !observation.checksTruncated &&
    required.every((check) => PASSING.has(check.status))
  return { required, passed }
}

function waitingEntry(check: WatchCheck) {
  const wait = check.waitingOn
  const entry: WaitingCheckEntry = {
    name: oneLine(check.name),
    url: oneLineUrl(check.url),
    waitingFor: wait?.kind ?? 'environment-review',
    environment: wait?.kind === 'environment-review' ? oneLineOrNull(wait.environment) : null,
    author: wait?.kind === 'workflow-approval' ? oneLineOrNull(wait.author) : null,
  }
  return entry
}

/** The wake's list of checks that wait on a person, or none. */
function waitingChanges(checks: readonly WatchCheck[], head: string | null) {
  const changes: WatchChange[] =
    checks.length === 0
      ? []
      : [{ kind: 'checks-waiting', headCommit: head, checks: checks.map(waitingEntry) }]
  return changes
}

/** What the watch asks of the checks: whether its first read is a baseline, and when it ends. */
export interface CheckFindingsInput {
  readonly until: ChangeRequestWatchUntil
  /** The first read of a watch until the request closes: it records the checks as seen. */
  readonly baseline: boolean
}

/** Failures not reported on this head, and the required checks passing once. */
function outcomeFindings(
  observation: WatchObservation,
  reported: ReturnType<typeof reportedOnHead>,
  baseline: boolean,
) {
  const head = observation.headCommit
  const checks = observation.checks ?? []
  const fresh = checks.filter(
    (check) => FAILING.has(check.status) && !reported.failures.has(check.name),
  )
  const changes: WatchChange[] = baseline
    ? []
    : fresh.map((check) => failedCheckChange(check, observation))
  const { required, passed } = requiredPassed(observation, checks)
  if (passed && reported.passedHead !== head && !baseline) {
    changes.push({
      kind: 'checks-passed',
      headCommit: head,
      names: required.map((check) => oneLine(check.name)),
    })
  }
  return {
    changes,
    reportedFailures: [...reported.failures, ...fresh.map((check) => check.name)],
    passedHead: passed ? head : reported.passedHead,
  }
}

/** Reads in a row of this head that found no checks at all; a changed head starts again. */
function checklessReadsOf(observation: WatchObservation, state: WatchState | null) {
  const none = observation.checks?.length === 0 && !observation.checksTruncated
  if (!none) return 0
  return (state?.headCommit === observation.headCommit ? state.checklessReads : 0) + 1
}

/**
 * What the checks tell a watch: failures and waits not reported on this head, the required checks
 * passing once, and for a watch until checks, whether they are done. A watch that ends while a
 * check waits on a person names it in its last message, even when it named it before.
 */
export function checkFindings(
  observation: WatchObservation,
  state: WatchState | null,
  input: CheckFindingsInput,
) {
  const head = observation.headCommit
  const reported = reportedOnHead(state, head)
  const checks = observation.checks ?? []
  const outcomes = outcomeFindings(observation, reported, input.baseline)
  const waiting = checks.filter(
    (check) => check.status === 'pending' && check.waitingOn !== undefined,
  )
  const running = checks.some(
    (check) => check.status === 'pending' && check.waitingOn === undefined,
  )
  const checklessReads = checklessReadsOf(observation, state)
  const watchesChecks = input.until === 'checks'
  const noChecks = watchesChecks && checklessReads >= WATCH_MAX_CHECKLESS_READS
  const done = noChecks || (watchesChecks && checks.length > 0 && !running)
  const newWaits = waiting.filter((check) => !reported.waits.has(check.name))
  const told = input.baseline ? [] : done ? waiting : newWaits
  const changes: WatchChange[] = [
    ...outcomes.changes,
    ...waitingChanges(told, head),
    ...(noChecks ? [{ kind: 'no-checks' as const, headCommit: head }] : []),
  ]
  return {
    changes,
    memory: {
      reportedFailures: outcomes.reportedFailures,
      reportedWaits: [...reported.waits, ...newWaits.map((check) => check.name)],
      passedHead: outcomes.passedHead,
      checklessReads,
    },
    running,
    done,
  }
}

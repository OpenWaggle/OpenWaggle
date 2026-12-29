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
 *
 * A head that shows no checks for `WATCH_NO_CHECKS_MS` is news once: a watch until checks ends with
 * it, and a watch until the request closes tells it when an earlier read found checks on this
 * request, so a repository that runs none never hears it. The watch cannot see a workflow's path
 * filters, so a push that only touches paths every workflow skips (a docs-only change) brings this
 * message too; the playbook and the `pull_request_watch` description say it may need no fix.
 */

/** A log tail kept for the message, in characters. */
const MAX_STORED_LOG = 6000
/**
 * How long a head may show no checks at all before the watch says none started: 10 minutes after
 * the first read that found it without any. T3 Code waits 15. A host lists a push's checks within
 * seconds, queued ones included, so 10 minutes rarely cuts off a late start, and a watch until
 * checks in a repository without checks ends sooner.
 */
export const WATCH_NO_CHECKS_MS = 10 * 60_000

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
  readonly now: number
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

/**
 * How long this head has shown no checks at all: the reads in a row and when the first one was.
 * A changed head starts again, and so does a state stored before the time was kept.
 */
function checklessOf(observation: WatchObservation, state: WatchState | null, now: number) {
  const none = observation.checks?.length === 0 && !observation.checksTruncated
  if (!none) return { reads: 0, since: null }
  const sameHead = state?.headCommit === observation.headCommit
  return {
    reads: (sameHead ? state.checklessReads : 0) + 1,
    since: sameHead ? (state.checklessSince ?? now) : now,
  }
}

/** Whether this read is the one that says no checks started on the head, once per head. */
function noChecksNews(
  observation: WatchObservation,
  state: WatchState | null,
  input: CheckFindingsInput,
  since: number | null,
) {
  const told = state?.headCommit === observation.headCommit && state.noChecksTold === true
  if (told || since === null || input.now - since < WATCH_NO_CHECKS_MS) return false
  return input.until === 'checks' || state?.checksSeen === true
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
  const checkless = checklessOf(observation, state, input.now)
  const noChecks = noChecksNews(observation, state, input, checkless.since)
  const done = input.until === 'checks' && (noChecks || (checks.length > 0 && !running))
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
      checklessReads: checkless.reads,
      ...(checkless.since === null ? {} : { checklessSince: checkless.since }),
      checksSeen: state?.checksSeen === true || checks.length > 0,
      noChecksTold: noChecks || (state?.headCommit === head && state.noChecksTold === true),
    },
    running,
    done,
  }
}

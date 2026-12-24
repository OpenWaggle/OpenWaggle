import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import {
  decodeWatchPending,
  decodeWatchState,
  EMPTY_PENDING,
  type WatchChange,
  type WatchPending,
  type WatchState,
} from './watch-model'
import { headWait, readsAgainSoon, WATCH_HEAD_WAIT_MS } from './watch-head-move'
import { commentFindings, commentMemory } from './watch-comments'
import type { WatchCheck, WatchObservation, WatchReadResult } from './watch-observation'
import { oneLine, oneLineUrl } from './watch-text'

/*
 * What one read means for one watch (glossary: Change request watch): the changes it reports
 * since its last wake, and when it stops. It reports a check that failed, the required checks
 * all passing, a comment or review by anyone but the account the Session acts as, a new conflict,
 * and the merge or close. It reports nothing for the Session's own comments and pushes, for checks
 * still running, or for a change it already reported.
 *
 * While a push has not reached the request (`watch-head-move.ts`) a watch says nothing of checks.
 * Once the request names the new head, which may have no checks yet, the "no checks ran" count
 * starts: `WATCH_MAX_CHECKLESS_READS` reads, so about four and a half minutes after the first read
 * that found the new head without checks. A repository that runs no checks ends there. The second
 * of those reads comes after `WATCH_HEAD_WAIT_MS`, not `WATCH_POLL_MS`: a host lists a push's
 * checks some seconds after it names the new head, and until a read finds them the Session's row
 * shows no checks running (QA of 51c9af6fb: 2 of 8 watches started 3 to 5 seconds after a push).
 */

/** How often a watch reads its request (issue #702). */
export const WATCH_POLL_MS = 2 * 60_000
/** Failed reads in a row after which a watch stops and says why. */
export const WATCH_MAX_FAILED_READS = 8
/** The most comments the pending changes hold; the message counts the rest. */
const MAX_PENDING_COMMENTS = 40
/** A log tail kept for the message, in characters. */
const MAX_STORED_LOG = 6000
/** Reads in a row of one head that found no checks, after which a watch until checks ends. */
export const WATCH_MAX_CHECKLESS_READS = 4

/** Why a watch stops once its last message is delivered. */
export type WatchEnding = 'merged' | 'closed' | 'checks-finished' | 'read-failures'

export interface WatchProgressInput {
  readonly until: ChangeRequestWatchUntil
  readonly stateJson: string | null
  readonly pendingJson: string | null
  readonly failedReads: number
}

export interface WatchProgress {
  readonly stateJson: string | null
  readonly pendingJson: string | null
  readonly ending: WatchEnding | null
  readonly checksRunning: boolean
  readonly failedReads: number
  readonly nextReadAt: number
}

const PASSING: ReadonlySet<string> = new Set(['passed', 'skipped'])
const FAILING: ReadonlySet<string> = new Set(['failed', 'cancelled'])

function pendingJsonOf(pending: WatchPending) {
  return pending.changes.length === 0 ? null : JSON.stringify(pending)
}

/** Adds changes; required checks passing supersedes the failures reported before them. */
function withChanges(pending: WatchPending, changes: readonly WatchChange[]) {
  let list = [...pending.changes]
  let omitted = pending.omittedComments
  for (const change of changes) {
    if (change.kind === 'checks-passed') {
      list = list.filter((entry) => entry.kind !== 'check-failed')
    }
    if (change.kind === 'comment') {
      const held = list.filter((entry) => entry.kind === 'comment').length
      if (held >= MAX_PENDING_COMMENTS) {
        omitted += 1
        continue
      }
    }
    list.push(change)
  }
  const next: WatchPending = { changes: list, omittedComments: omitted }
  return next
}

function failedRead(
  input: WatchProgressInput,
  result: Extract<WatchReadResult, { kind: 'failed' }>,
  now: number,
) {
  const keep = {
    stateJson: input.stateJson,
    checksRunning: false,
  }
  // A rate limit is the host saying "later", not a failure: wait for it and count nothing.
  if (result.retryAt !== null) {
    const progress: WatchProgress = {
      ...keep,
      pendingJson: input.pendingJson,
      ending: null,
      failedReads: input.failedReads,
      nextReadAt: Math.max(result.retryAt, now),
    }
    return progress
  }
  const failedReads = input.failedReads + 1
  const stops = failedReads >= WATCH_MAX_FAILED_READS
  const pending = decodeWatchPending(input.pendingJson) ?? EMPTY_PENDING
  const progress: WatchProgress = {
    ...keep,
    pendingJson: stops
      ? pendingJsonOf(
          withChanges(pending, [
            { kind: 'reads-failed', count: failedReads, message: result.message },
          ]),
        )
      : input.pendingJson,
    ending: stops ? 'read-failures' : null,
    failedReads,
    nextReadAt: now + WATCH_POLL_MS,
  }
  return progress
}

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

/** What the head's state says before this read: failures reported and a pass reported. */
function reportedOnHead(state: WatchState | null, head: string | null) {
  const sameHead = state?.headCommit === head
  return {
    failures: new Set(sameHead ? (state?.reportedFailures ?? []) : []),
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

/**
 * What the checks tell a watch: failures not reported on this head, and the required checks
 * passing once. A baseline read records them as seen and reports nothing.
 */
function checkFindings(observation: WatchObservation, state: WatchState | null, baseline: boolean) {
  const head = observation.headCommit
  const reported = reportedOnHead(state, head)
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
  const running = checks.some((check) => check.status === 'pending')
  const none = observation.checks !== null && checks.length === 0 && !observation.checksTruncated
  return {
    changes,
    reportedFailures: [...reported.failures, ...fresh.map((check) => check.name)],
    passedHead: passed ? head : reported.passedHead,
    running,
    finished: observation.checks !== null && checks.length > 0 && !running,
    // A changed head starts the count again.
    checklessReads: none ? (state?.headCommit === head ? state.checklessReads : 0) + 1 : 0,
  }
}

function closedProgress(
  input: WatchProgressInput,
  observation: WatchObservation,
  state: WatchState | null,
  now: number,
) {
  const ending: WatchEnding = observation.state === 'merged' ? 'merged' : 'closed'
  const pending = decodeWatchPending(input.pendingJson) ?? EMPTY_PENDING
  // A request already closed when the watch first read it gives the Session no news.
  const changes: WatchChange[] = state === null ? [] : [{ kind: ending }]
  const progress: WatchProgress = {
    stateJson: input.stateJson,
    pendingJson: pendingJsonOf(withChanges(pending, changes)),
    ending,
    checksRunning: false,
    failedReads: 0,
    nextReadAt: now + WATCH_POLL_MS,
  }
  return progress
}

/** A conflict the watch had not seen: a request conflicted at its first read is not news. */
function conflictChanges(observation: WatchObservation, state: WatchState | null) {
  const changes: WatchChange[] =
    observation.mergeability === 'conflicting' && state?.conflicted === false
      ? [{ kind: 'conflicted' }]
      : []
  return changes
}

/** The comments to report, when they were read and the Session's account is known. */
function readComments(
  observation: WatchObservation,
  viewer: string | null,
  state: WatchState | null,
) {
  if (observation.comments === null || viewer === null) return null
  return commentFindings(observation.comments, viewer, state)
}

/** What the watch remembers after a read that found the request open. */
function nextState(read: {
  readonly observation: WatchObservation
  readonly state: WatchState | null
  readonly viewer: string | null
  readonly checks: ReturnType<typeof checkFindings>
  readonly comments: ReturnType<typeof commentFindings> | null
  readonly headWaits: number
}) {
  const { observation, state } = read
  const next: WatchState = {
    viewer: read.viewer,
    headCommit: observation.headCommit,
    ...commentMemory(read.comments, state, observation.updatedAt),
    reportedFailures: read.checks.reportedFailures,
    passedHead: read.checks.passedHead,
    checklessReads: read.checks.checklessReads,
    // Only a delivered wake changes the count (watch-stuck-checks.ts); a read keeps it.
    failedCheckWakes: state?.failedCheckWakes ?? 0,
    headWaits: read.headWaits,
    conflicted:
      observation.mergeability === 'unknown'
        ? (state?.conflicted ?? false)
        : observation.mergeability === 'conflicting',
  }
  return next
}

/** Whether a watch until checks gives up on a head that runs none: it would read for ever. */
function noChecksRan(input: WatchProgressInput, checks: ReturnType<typeof checkFindings>) {
  return input.until === 'checks' && checks.checklessReads >= WATCH_MAX_CHECKLESS_READS
}

function checksEnding(input: WatchProgressInput, done: boolean) {
  const ending: WatchEnding | null = input.until === 'checks' && done ? 'checks-finished' : null
  return ending
}

/**
 * What a read means for one watch. The first read (no state) sets what the watch counts as already
 * seen: the comments then, and, for a watch until the request closes, the checks then. A watch
 * until checks finish reports the checks it first reads, since those are what it was asked about.
 */
export function advanceWatch(input: WatchProgressInput, result: WatchReadResult, now: number) {
  if (result.kind === 'failed') return failedRead(input, result, now)
  const { observation } = result
  const state = decodeWatchState(input.stateJson)
  if (observation.state === 'merged' || observation.state === 'closed') {
    return closedProgress(input, observation, state, now)
  }
  // Checks of a head the push replaced, or read at another moment, count as not read.
  const { waits, seen, headWaits } = headWait(observation, state)
  const checks = checkFindings(seen, state, state === null && input.until === 'closed')
  const viewer = observation.viewer ?? state?.viewer ?? null
  const comments = readComments(observation, viewer, state)
  const noChecks = noChecksRan(input, checks)
  const changes: WatchChange[] = [
    ...checks.changes,
    ...(noChecks ? [{ kind: 'no-checks' as const, headCommit: observation.headCommit }] : []),
    ...conflictChanges(observation, state),
    ...(comments?.changes ?? []),
  ]
  const pending = withChanges(decodeWatchPending(input.pendingJson) ?? EMPTY_PENDING, changes)
  const progress: WatchProgress = {
    stateJson: JSON.stringify(
      nextState({ observation, state, viewer, checks, comments, headWaits }),
    ),
    pendingJson: pendingJsonOf(pending),
    ending: checksEnding(input, checks.finished || noChecks),
    // The push's checks are about to run.
    checksRunning: checks.running || waits,
    failedReads: 0,
    nextReadAt:
      now + (readsAgainSoon(waits, checks.checklessReads) ? WATCH_HEAD_WAIT_MS : WATCH_POLL_MS),
  }
  return progress
}

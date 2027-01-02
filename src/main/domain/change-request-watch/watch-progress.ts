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
import type { WatchObservation, WatchReadResult } from './watch-observation'
import { checkFindings } from './watch-check-findings'

/*
 * What one read means for one watch (glossary: Change request watch): the changes it reports
 * since its last wake, and when it stops. It reports a check that failed, the required checks
 * all passing, a comment or review by anyone but the account the Session acts as, a new conflict,
 * and the merge or close. It reports nothing for the Session's own comments and pushes, for checks
 * still running, or for a change it already reported.
 *
 * While a push has not reached the request (`watch-head-move.ts`) a watch says nothing of checks.
 * Once the request names the new head, which may have no checks yet, the "no checks started" clock
 * starts: `WATCH_NO_CHECKS_MS` after the first read that found the new head without checks, the
 * watch says so once (`watch-check-findings.ts`), and a watch until checks ends there. The second
 * of those reads comes after `WATCH_HEAD_WAIT_MS`, not `WATCH_POLL_MS`: a host lists a push's
 * checks some seconds after it names the new head, and until a read finds them the Session's row
 * shows no checks running (QA of 51c9af6fb: 2 of 8 watches started 3 to 5 seconds after a push).
 */

/** How often a watch reads its request (issue #702). */
export const WATCH_POLL_MS = 2 * 60_000
/** Failed reads in a row after which a watch stops and says why. */
export const WATCH_MAX_FAILED_READS = 8
/** The most comments the pending changes hold; the message counts the rest. */
export const MAX_PENDING_COMMENTS = 40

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
    ...read.checks.memory,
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
  const checks = checkFindings(seen, state, {
    until: input.until,
    baseline: state === null && input.until === 'closed',
    now,
  })
  const viewer = observation.viewer ?? state?.viewer ?? null
  const comments = readComments(observation, viewer, state)
  const changes: WatchChange[] = [
    ...checks.changes,
    ...conflictChanges(observation, state),
    ...(comments?.changes ?? []),
  ]
  const pending = withChanges(decodeWatchPending(input.pendingJson) ?? EMPTY_PENDING, changes)
  const progress: WatchProgress = {
    stateJson: JSON.stringify(
      nextState({ observation, state, viewer, checks, comments, headWaits }),
    ),
    pendingJson: pendingJsonOf(pending),
    ending: checksEnding(input, checks.done),
    // The push's checks are about to run.
    checksRunning: checks.running || waits,
    failedReads: 0,
    nextReadAt:
      now +
      (readsAgainSoon(waits, checks.memory.checklessReads) ? WATCH_HEAD_WAIT_MS : WATCH_POLL_MS),
  }
  return progress
}

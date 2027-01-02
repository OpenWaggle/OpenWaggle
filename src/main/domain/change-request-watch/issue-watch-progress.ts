import { commentFindings, commentMemory } from './watch-comments'
import {
  decodeIssueWatchPending,
  decodeIssueWatchState,
  EMPTY_ISSUE_PENDING,
  type IssueWatchChange,
  type IssueWatchPending,
  type IssueWatchState,
} from './issue-watch-model'
import type { IssueWatchObservation, IssueWatchReadResult } from './issue-watch-observation'
import {
  MAX_PENDING_COMMENTS,
  WATCH_MAX_FAILED_READS,
  WATCH_POLL_MS,
  type WatchEnding,
  type WatchProgress,
  type WatchProgressInput,
} from './watch-progress'

/*
 * What one read means for one watch of an issue (glossary: Change request watch, extended to
 * issues): the changes it reports since its last wake. It reports a comment by anyone but the
 * account the Session acts as (leaving out the bot notices a request's watch leaves out), the issue
 * closing or reopening, and labels or assignees added or removed. It reports nothing for the
 * Session's own comments or for a change it already reported; the first read sets what the watch
 * counts as already seen.
 *
 * Unlike a request's watch, a close does not end it: a reopen is news too, so the watch goes on
 * until the Session unlinks the issue, its reads keep failing, or it brought only comments for
 * `WATCH_MAX_COMMENT_ONLY_WAKES` wakes in a row (`issue-watch-message.ts`).
 */

/**
 * The most label and assignee changes a busy Session's pending wake holds. A close, a reopen and
 * the failed-read notice are never dropped, and comments have their own cap.
 */
const MAX_PENDING_FIELD_CHANGES = 80
/** The most closes and reopens held; a flapping issue keeps its latest ones. */
const MAX_PENDING_STATE_CHANGES = 20

function pendingJsonOf(pending: IssueWatchPending) {
  return pending.changes.length === 0 ? null : JSON.stringify(pending)
}

function isStateChange(change: IssueWatchChange) {
  return change.kind === 'issue-closed' || change.kind === 'issue-reopened'
}

function withChanges(pending: IssueWatchPending, changes: readonly IssueWatchChange[]) {
  const list = [...pending.changes]
  let omitted = pending.omittedComments
  for (const change of changes) {
    if (change.kind === 'comment') {
      const held = list.filter((entry) => entry.kind === 'comment').length
      if (held >= MAX_PENDING_COMMENTS) {
        omitted += 1
        continue
      }
    }
    // A label flipped back and forth while the Session is busy would grow the list with no end.
    if (
      (change.kind === 'labels-changed' || change.kind === 'assignees-changed') &&
      list.filter((entry) => entry.kind === change.kind).length >= MAX_PENDING_FIELD_CHANGES
    ) {
      continue
    }
    if (change.kind === 'issue-closed' || change.kind === 'issue-reopened') {
      const oldest = list.findIndex(isStateChange)
      if (list.filter(isStateChange).length >= MAX_PENDING_STATE_CHANGES) list.splice(oldest, 1)
    }
    list.push(change)
  }
  const next: IssueWatchPending = { changes: list, omittedComments: omitted }
  return next
}

function failedRead(
  input: WatchProgressInput,
  result: Extract<IssueWatchReadResult, { kind: 'failed' }>,
  now: number,
) {
  // A rate limit is the host saying "later", not a failure: wait for it and count nothing.
  if (result.retryAt !== null) {
    const waiting: WatchProgress = {
      stateJson: input.stateJson,
      pendingJson: input.pendingJson,
      ending: null,
      checksRunning: false,
      failedReads: input.failedReads,
      nextReadAt: Math.max(result.retryAt, now),
    }
    return waiting
  }
  const failedReads = input.failedReads + 1
  const stops = failedReads >= WATCH_MAX_FAILED_READS
  const pending = decodeIssueWatchPending(input.pendingJson) ?? EMPTY_ISSUE_PENDING
  const ending: WatchEnding | null = stops ? 'read-failures' : null
  const progress: WatchProgress = {
    stateJson: input.stateJson,
    pendingJson: stops
      ? pendingJsonOf(
          withChanges(pending, [
            { kind: 'reads-failed', count: failedReads, message: result.message },
          ]),
        )
      : input.pendingJson,
    ending,
    checksRunning: false,
    failedReads,
    nextReadAt: now + WATCH_POLL_MS,
  }
  return progress
}

function lowered(names: readonly string[]) {
  return new Set(names.map((name) => name.toLowerCase()))
}

/** The names in `now` that `before` did not hold, and those it held that `now` lacks. */
function difference(before: readonly string[], now: readonly string[]) {
  const had = lowered(before)
  const has = lowered(now)
  return {
    added: now.filter((name) => !had.has(name.toLowerCase())),
    removed: before.filter((name) => !has.has(name.toLowerCase())),
  }
}

/** The state, label and assignee changes since the last read; a first read has none to report. */
function fieldChanges(observation: IssueWatchObservation, state: IssueWatchState | null) {
  const changes: IssueWatchChange[] = []
  if (state === null) return changes
  if (state.state !== observation.state) {
    changes.push(
      observation.state === 'closed'
        ? { kind: 'issue-closed', reason: observation.stateReason }
        : { kind: 'issue-reopened' },
    )
  }
  const labels = difference(state.labels, observation.labels)
  if (labels.added.length > 0 || labels.removed.length > 0) {
    changes.push({ kind: 'labels-changed', ...labels })
  }
  const assignees = difference(state.assignees, observation.assignees)
  if (assignees.added.length > 0 || assignees.removed.length > 0) {
    changes.push({ kind: 'assignees-changed', ...assignees })
  }
  return changes
}

/** What a read of the issue means for one watch. */
export function advanceIssueWatch(
  input: WatchProgressInput,
  result: IssueWatchReadResult,
  now: number,
) {
  if (result.kind === 'failed') return failedRead(input, result, now)
  const { observation } = result
  const state = decodeIssueWatchState(input.stateJson)
  const viewer = observation.viewer ?? state?.viewer ?? null
  const comments =
    observation.comments === null || viewer === null
      ? null
      : commentFindings(observation.comments, viewer, state)
  const changes: IssueWatchChange[] = [
    ...fieldChanges(observation, state),
    ...(comments?.changes ?? []),
  ]
  const pending = withChanges(
    decodeIssueWatchPending(input.pendingJson) ?? EMPTY_ISSUE_PENDING,
    changes,
  )
  const next: IssueWatchState = {
    viewer,
    state: observation.state,
    labels: observation.labels,
    assignees: observation.assignees,
    ...commentMemory(comments, state, observation.updatedAt),
  }
  const progress: WatchProgress = {
    stateJson: JSON.stringify(next),
    pendingJson: pendingJsonOf(pending),
    ending: null,
    checksRunning: false,
    failedReads: 0,
    nextReadAt: now + WATCH_POLL_MS,
  }
  return progress
}

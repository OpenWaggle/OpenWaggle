import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { LinkedChangeRequestSnapshot } from '@shared/types/linked-change-request'

/*
 * The check counts of a Linked change request's snapshot: from a detail or a checks read, which
 * list every check, and what a summary's one checks state still agrees with.
 */

export type LinkedChecks = NonNullable<LinkedChangeRequestSnapshot['checks']>
type CheckList = readonly {
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  readonly waitingOn?: unknown
}[]

/**
 * Where the counts came from: the head commit of the detail or checks read that listed them, and
 * when. A summary sees only a checks state, so this is how it can tell whether they still hold.
 */
export interface CountsSource {
  readonly headCommit: string | null
  readonly readAt: number
}

/**
 * The counts a link shows of a request's checks; a cancelled check counts as failed. A pending
 * check that waits on a person (a workflow approval, an environment review) also counts as waiting.
 */
export function checksRollup(list: CheckList) {
  const checks: LinkedChecks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  const failedNames: string[] = []
  let { passed, failed, pending } = checks
  let waiting = 0
  for (const check of list) {
    if (check.status === 'passed') passed += 1
    if (check.status === 'pending') pending += 1
    if (check.status === 'pending' && check.waitingOn !== undefined) waiting += 1
    if (check.status === 'failed' || check.status === 'cancelled') {
      failed += 1
      failedNames.push(check.name)
    }
  }
  return {
    passed,
    failed,
    pending,
    ...(waiting > 0 ? { waiting } : {}),
    failedNames,
  } satisfies LinkedChecks
}

/** What a summary may say of counts that hold a run waiting for approval. */
export interface WaitsSeen {
  /** The counts came from a read of the summary's own head commit. */
  readonly sameHead: boolean
  /** That read is recent enough to stand for now (within the snapshot's recheck interval). */
  readonly fresh: boolean
}

/** What `counts` say of a summary of `headCommit` read at `now`, fresh for `freshMs`. */
export function waitsSeenBy(
  counts: CountsSource | null,
  headCommit: string | null,
  now: number,
  freshMs: number,
) {
  const seen: WaitsSeen = {
    sameHead: headCommit !== null && counts?.headCommit === headCommit,
    fresh: counts !== null && now - counts.readAt < freshMs,
  }
  return seen
}

/**
 * A run that waits for approval has no check run, so a summary's rollup says passing, or none when
 * it is the head's only run. Passing reads the same whether the run still waits or someone
 * approved it on GitHub and it passed. So counts holding a wait are kept only for the head they
 * were read on and only while fresh; once stale they are unknown (null) until a detail or checks
 * read lists them again. On another head the summary's own rule applies. Undefined when the counts
 * hold no wait, or a failure, which a passing or empty rollup contradicts.
 */
function unseenWaits(
  state: ChangeRequestSummary['checksState'],
  previous: LinkedChecks | null,
  seen: WaitsSeen,
) {
  if (previous === null || (previous.waiting ?? 0) === 0 || previous.failed > 0) return undefined
  if ((state !== 'passing' && state !== 'none') || !seen.sameHead) return undefined
  return seen.fresh ? previous : null
}

/** Counts a summary's checks state still agrees with, or null when they are stale or unknown. */
export function summaryChecks(
  summary: ChangeRequestSummary,
  previous: LinkedChecks | null,
  seen: WaitsSeen,
) {
  const state = summary.checksState
  const none: LinkedChecks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  const waits = unseenWaits(state, previous, seen)
  if (waits !== undefined) return waits
  if (state === 'none') return none
  if (state === 'unknown' || previous === null) return previous
  const agrees =
    (state === 'passing' && previous.failed === 0 && previous.pending === 0) ||
    (state === 'failing' && previous.failed > 0) ||
    (state === 'pending' && previous.pending > 0 && previous.failed === 0)
  return agrees ? previous : null
}

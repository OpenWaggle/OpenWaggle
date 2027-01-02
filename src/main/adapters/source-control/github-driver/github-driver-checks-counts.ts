import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestChecksCounts } from '@shared/types/change-request-hosted'

/*
 * A list row's checks by outcome, from the counts GitHub's rollup keeps (`checkRunCountsByState`
 * and `statusContextCountsByState` of the head's `statusCheckRollup.contexts`), so the list's own
 * request says "7/7" with no read of the contexts. GitHub Enterprise Server is not asked: the
 * fields are read on github.com and `*.ghe.com` only, as `mergeStateStatus` is.
 */

/**
 * The counts' selection. It answers under the key `counts`, so a detail's own `contexts(first: N)`
 * never clashes with it; `first: 1` because GraphQL asks for a page, and only the counts are read.
 */
export const CHECK_COUNTS_SELECTION = `counts: contexts(first: 1) {
      checkRunCount checkRunCountsByState { state count }
      statusContextCount statusContextCountsByState { state count }
    }`

const StateCountSchema = Schema.Struct({ state: Schema.String, count: Schema.Number })

export const CheckCountsSchema = Schema.Struct({
  checkRunCount: Schema.Number,
  checkRunCountsByState: Schema.NullOr(Schema.Array(StateCountSchema)),
  statusContextCount: Schema.Number,
  statusContextCountsByState: Schema.NullOr(Schema.Array(StateCountSchema)),
})
export type GithubCheckCounts = SchemaType<typeof CheckCountsSchema>

type Bucket = 'passed' | 'failed' | 'pending'

/** A check run's `CheckRunState`: its status while it runs, its conclusion once it completed. */
const CHECK_RUN_BUCKETS: ReadonlyMap<string, Bucket> = new Map([
  ['SUCCESS', 'passed'],
  // Completed with no conclusion the host names: nothing is left to wait for, and nothing failed.
  ['COMPLETED', 'passed'],
  ['NEUTRAL', 'passed'],
  ['SKIPPED', 'passed'],
  ['FAILURE', 'failed'],
  ['TIMED_OUT', 'failed'],
  ['CANCELLED', 'failed'],
  ['ACTION_REQUIRED', 'failed'],
  ['STARTUP_FAILURE', 'failed'],
  ['STALE', 'failed'],
  ['QUEUED', 'pending'],
  ['IN_PROGRESS', 'pending'],
  ['WAITING', 'pending'],
  ['PENDING', 'pending'],
])

/** A commit status's `StatusState`. */
const STATUS_BUCKETS: ReadonlyMap<string, Bucket> = new Map([
  ['SUCCESS', 'passed'],
  ['FAILURE', 'failed'],
  ['ERROR', 'failed'],
  ['PENDING', 'pending'],
  ['EXPECTED', 'pending'],
])

/**
 * The counts a row shows, or none when the head has no checks. A state GitHub adds later counts in
 * `total` only, as `unknown` does for the rollup.
 */
export function githubChecksCounts(counts: GithubCheckCounts | null | undefined) {
  if (counts === null || counts === undefined) return null
  const total = counts.checkRunCount + counts.statusContextCount
  if (total <= 0) return null
  const sums: Record<Bucket, number> = { passed: 0, failed: 0, pending: 0 }
  const groups = [
    { states: counts.checkRunCountsByState, buckets: CHECK_RUN_BUCKETS },
    { states: counts.statusContextCountsByState, buckets: STATUS_BUCKETS },
  ]
  for (const { states, buckets } of groups) {
    for (const { state, count } of states ?? []) {
      const bucket = buckets.get(state)
      if (bucket !== undefined) sums[bucket] += count
    }
  }
  const value: ChangeRequestChecksCounts = { ...sums, total }
  return value
}

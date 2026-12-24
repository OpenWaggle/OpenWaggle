import { WATCH_MAX_HEAD_WAITS, type WatchState } from './watch-model'
import type { WatchObservation } from './watch-observation'

/*
 * A push moves the head branch at once, and the host moves the request to it some seconds later:
 * until then it names the old head and lists the old head's checks (QA of 395286b5c: a watch
 * started 5 to 30 seconds after a push woke with "passed on commit 13b6255" while the head was
 * already ba4e3b2). While a read says the head is moving, a watch reports nothing about checks,
 * neither wakes nor ends on them, and reads again, fresh, after `WATCH_HEAD_WAIT_MS`. After
 * `WATCH_MAX_HEAD_WAITS` such reads in a row it takes the head the host names, and keeps taking it
 * until a read says the head has settled: a branch that stays ahead costs one run of waits, not
 * one after every read that reported.
 */

/** How soon a watch reads again while it waits for the request to reach a push. */
export const WATCH_HEAD_WAIT_MS = 30_000

function waitsOf(state: WatchState | null) {
  return state?.headWaits ?? 0
}

/** Whether a watch has not read the request yet, or waits for it to reach a push. */
export function readsFresh(states: readonly (WatchState | null)[]) {
  return states.some(
    (state) => state === null || (waitsOf(state) > 0 && waitsOf(state) < WATCH_MAX_HEAD_WAITS),
  )
}

/** Whether every watch of the request will wait on this read, and so throw its logs away. */
export function everyWatchWaits(states: readonly (WatchState | null)[], moving: boolean) {
  return moving && states.every((state) => waitsOf(state) < WATCH_MAX_HEAD_WAITS)
}

/**
 * Whether the checks read may describe another commit than the summary's head: the checks read
 * named another head (it was read at another moment), or the head branch points elsewhere.
 */
export function headMoving(
  summaryHead: string | null,
  read: { readonly headCommit: string | null; readonly branchCommit: string | null },
) {
  const checksHead = read.headCommit ?? summaryHead
  if (summaryHead !== null && checksHead !== summaryHead) return true
  return read.branchCommit !== null && read.branchCommit !== checksHead
}

/**
 * What a read means for a watch's checks while the head may be moving: `seen` is the observation
 * with the checks left out when the watch waits, and `headWaits` the count to keep.
 */
export function headWait(observation: WatchObservation, state: WatchState | null) {
  const waits = observation.headMoving && waitsOf(state) < WATCH_MAX_HEAD_WAITS
  const seen: WatchObservation = waits ? { ...observation, checks: null } : observation
  // Spent, the count stays at its cap while reads still say the head moves.
  const headWaits = observation.headMoving ? Math.min(waitsOf(state) + 1, WATCH_MAX_HEAD_WAITS) : 0
  return { waits, seen, headWaits }
}

/**
 * Whether the next read comes after `WATCH_HEAD_WAIT_MS`: the watch waits for a push, or this was
 * the first read of a head that found no checks, which a host lists some seconds after the head.
 */
export function readsAgainSoon(waits: boolean, checklessReads: number) {
  return waits || checklessReads === 1
}

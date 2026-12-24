import { decodeWatchState, type WatchChange } from './watch-model'

/*
 * The cap on a watch whose checks keep failing (issue #702, decided after pull request 2). An
 * agent that cannot fix a check would otherwise be woken for every failed run for ever. The watch
 * counts its wakes that brought a failed check in its stored state: a wake that brought a failed
 * check adds one, even when the required checks passed in it too (an optional check that keeps
 * failing would otherwise never reach the cap); a wake that brought the required checks passing
 * and no failed check starts the count again; a wake with neither (comments, a conflict) leaves it
 * as it is. At the cap the wake is the watch's last, and it says why.
 */

/** Wakes in a row that each brought a failed check, with no pass between, after which it stops. */
export const WATCH_MAX_FAILED_CHECK_WAKES = 10

const STOPPED =
  'This watch has stopped, and no more messages will come from it. To keep watching, start a new watch with pull_request_watch.'

/** The count of wakes in a row that brought a failed check once this wake is delivered. */
function countAfter(previous: number, changes: readonly WatchChange[]) {
  const has = (kind: WatchChange['kind']) => changes.some((change) => change.kind === kind)
  if (has('check-failed')) return previous + 1
  return has('checks-passed') ? 0 : previous
}

/**
 * What a wake's checks make of the watch: whether it stops, the changes its message shows (with
 * the reason it stops), that message's section and status line, and the state that keeps the
 * count once the wake is delivered. A watch that ends anyway (`ending`) says why it ends instead,
 * and a state the watch cannot read keeps no count: the next read replaces it.
 */
export function failedChecksCap(
  stateJson: string | null,
  changes: readonly WatchChange[],
  ending: string | null,
) {
  const state = decodeWatchState(stateJson)
  const previous = state?.failedCheckWakes ?? 0
  const count = countAfter(previous, changes)
  const stops = ending === null && count >= WATCH_MAX_FAILED_CHECK_WAKES
  const shown: readonly WatchChange[] = stops
    ? [...changes, { kind: 'checks-keep-failing', count }]
    : changes
  return {
    stops,
    changes: shown,
    section: stops
      ? `## The checks keep failing\n\nThe last ${count} messages of this watch about its checks each brought a failed check, so the watch has stopped.`
      : null,
    status: stops ? STOPPED : null,
    stateJson:
      state === null || count === previous
        ? stateJson
        : JSON.stringify({ ...state, failedCheckWakes: count }),
  }
}

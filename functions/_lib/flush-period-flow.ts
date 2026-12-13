/**
 * The flush's part in weekly and monthly totals (./flush-periods.ts): storing the period entries
 * of a day it sends, and choosing an ended week or month once no day is left to send.
 */
import { serializeBufferEntry } from './buffer-entry'
import type { KeyValueStore } from './cloudflare'
import { deterministicUuid } from './flush-aggregate'
import { attempt, inKvBatches, type OperationBudget } from './flush-budget'
import {
  dailyEntry,
  type FlushGroup,
  groupExpiration,
  groupLastDay,
  PERIOD_KEY_PREFIX,
  PERIOD_KINDS,
  periodEntries,
  periodKey,
} from './flush-periods'
import {
  type BufferListing,
  type FlushSelection,
  isAgedDay,
  listBufferKeys,
  type ReadEntry,
  selectEntries,
  waitingPeriodKeys,
} from './flush-selection'
import { addUpEntries } from './flush-totals'

/**
 * Stores the week and month entries of a day's set (./flush-periods.ts) before the set is sent.
 * Each key derives from its buffer key, so a resent set writes the same keys again instead of
 * counting an Install twice. Returns how many belong to an ended period, which the workflow
 * then calls again to send, or `undefined` when a write failed.
 */
async function writePeriodEntries(
  store: KeyValueStore,
  entries: readonly ReadEntry[],
  todayEpochDay: number,
) {
  const periods = entries.flatMap(({ key, entry }) =>
    periodEntries(entry).map((period) => ({ ...period, bufferKey: key })),
  )
  const uuids = await Promise.all(
    periods.map(({ kind, bufferKey }) =>
      deterministicUuid(JSON.stringify([PERIOD_KEY_PREFIX, kind, bufferKey])),
    ),
  )
  const writes = periods.map((period, index) => {
    const group = { kind: period.kind, start: period.entry.day }
    return {
      key: periodKey(period.kind, period.entry.day, uuids[index] ?? ''),
      value: serializeBufferEntry(period.entry),
      expiration: groupExpiration(group),
      ended: isAgedDay(groupLastDay(group), todayEpochDay),
    }
  })
  const written = await inKvBatches(writes, ({ key, value, expiration }) =>
    attempt(() => store.put(key, value, { expiration })),
  )
  return written.every(Boolean) ? writes.filter(({ ended }) => ended).length : undefined
}

/**
 * The weeks and months, once every buffer key is listed. Their keys are listed afresh each call,
 * weeks and months apart, so a month with more keys than the listed pages cannot hide the weeks;
 * within a kind, ended periods sort before the current one. A call that sends a day only counts
 * them, so the workflow calls again for an ended one; a call with no day to send sends the
 * oldest ended week or month.
 */
export async function withPeriods(
  store: KeyValueStore,
  budget: OperationBudget,
  listing: BufferListing,
  days: FlushSelection,
  today: number,
) {
  if (!listing.complete) return days
  const listings = await Promise.all(
    PERIOD_KINDS.map((kind) =>
      listBufferKeys(store, budget, undefined, `${PERIOD_KEY_PREFIX}${kind}:`),
    ),
  )
  const periods = { keys: listings.flatMap(({ keys }) => keys) }
  // Period keys past the listed pages make the workflow call again once this call progressed.
  const unlisted = listings.every(({ complete }) => complete) ? 0 : 1
  if (days.group !== undefined) {
    const waiting = waitingPeriodKeys(periods.keys, today)
    return {
      ...days,
      remaining: days.remaining + waiting.ready + unlisted,
      held: days.held + waiting.held,
    } satisfies FlushSelection
  }
  const selection = await selectEntries(store, periods.keys, today, budget)
  return {
    ...selection,
    corrupt: [...days.corrupt, ...selection.corrupt],
    published: [...days.published, ...selection.published],
    remaining: days.remaining + selection.remaining + unlisted,
    held: days.held + selection.held,
  } satisfies FlushSelection
}

/**
 * The totals a set publishes. A day first stores its period entries, and leaves out the fields
 * only its week or month publishes; `ended` counts the entries of ended periods it stored. It is
 * `undefined` when a period entry could not be stored, so the day is not sent.
 */
export async function preparedSet(
  store: KeyValueStore,
  group: FlushGroup,
  entries: readonly ReadEntry[],
  todayEpochDay: number,
) {
  if (group.kind !== 'day') {
    return {
      totals: addUpEntries(
        group.start,
        entries.map(({ entry }) => entry),
      ),
      ended: 0,
    }
  }
  const ended = await writePeriodEntries(store, entries, todayEpochDay)
  if (ended === undefined) return undefined
  return {
    totals: addUpEntries(
      group.start,
      entries.map(({ entry }) => dailyEntry(entry)),
    ),
    ended,
  }
}

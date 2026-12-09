/**
 * Which buffered entries one flush call sends: the oldest day, or else the oldest ended week or
 * month (./flush-periods.ts), that may be published among the keys it lists, read within the
 * call's KV budget. See `handleFlushRequest` in ./flush-route.ts.
 */
import { usageStatisticsEpochDay } from '../../src/shared/usage-statistics/validation'
import {
  BUFFER_KEY_PREFIX,
  type BufferEntry,
  bufferKeyDay,
  flushedKey,
  hasAppEvents,
  parseBufferEntry,
} from './buffer-entry'
import type { KeyValueStore } from './cloudflare'
import { MAX_SELECTED_ENTRIES, type OperationBudget } from './flush-budget'
import { type FlushGroup, groupLastDay, periodKeyGroup } from './flush-periods'
import { isRecord, parseJsonBytes, readLimitedBody } from './http'

/** Entries one flush adds up at most. */
const FLUSH_MAX_ENTRIES = 50
/**
 * Fewest entries with accepted app events that a recent day is sent with. All records of one
 * flush reach PostHog in one batch with one ingestion time, so a batch made of a single request's
 * entry would hand that Install's day back whole; a recent day waits until it has this many.
 */
export const FLUSH_MIN_DAY_ENTRIES = 5
/**
 * Age at which a day is sent whatever its count: once two full UTC days, the day itself
 * included, have ended, so a day of 1 October is sent from 3 October. A small install base
 * gets its statistics two to three days after the day, and no entry outlives its retention
 * unsent. A week or month is sent once its last day is this old.
 */
export const FLUSH_AGED_DAY_DAYS = 2
const LIST_LIMIT = 1000
const LIST_MAX_PAGES = 5
const FLUSH_BODY_MAX_BYTES = 4096
const CURSOR_MAX_LENGTH = 1024
/** Entries read for a day at a time, as many as KV serves in parallel. */
const READ_CHUNK = 6
/** KV operations an entry read can cost: its value, then its tombstone. */
const OPERATIONS_PER_READ = 2

/** Listed keys of one day, week or month. */
export interface KeyGroup {
  readonly group: FlushGroup
  readonly keys: readonly string[]
}

export interface ReadEntry {
  readonly key: string
  readonly entry: BufferEntry
}

export interface BufferListing {
  readonly keys: readonly string[]
  /** `false` when more keys follow; `cursor` then lists them. */
  readonly complete: boolean
  readonly cursor?: string
}

/** The cursor the job passes back to list on from where the last call stopped. */
export async function readFlushCursor(request: Request) {
  const body = await readLimitedBody(request.body, FLUSH_BODY_MAX_BYTES)
  if (!body.ok) return { ok: false } as const
  if (body.bytes.byteLength === 0) return { ok: true, cursor: undefined } as const
  const parsed = parseJsonBytes(body.bytes)
  if (!parsed.ok || !isRecord(parsed.value)) return { ok: false } as const
  const { cursor } = parsed.value
  if (cursor === undefined) return { ok: true, cursor: undefined } as const
  const valid = typeof cursor === 'string' && cursor.length <= CURSOR_MAX_LENGTH
  return valid ? ({ ok: true, cursor } as const) : ({ ok: false } as const)
}

/**
 * Buffer keys, or with `prefix` period keys, from `cursor`, or from the start, following KV's
 * cursor: a page can be short, even empty, while more keys follow. Stops after a few pages or
 * when the budget runs low.
 */
export async function listBufferKeys(
  store: KeyValueStore,
  budget: OperationBudget,
  start: string | undefined,
  prefix = BUFFER_KEY_PREFIX,
) {
  const keys: string[] = []
  let cursor = start
  for (let page = 0; page < LIST_MAX_PAGES && budget.allows(1); page += 1) {
    const result = await store.list({
      prefix,
      limit: LIST_LIMIT,
      ...(cursor === undefined ? {} : { cursor }),
    })
    keys.push(...result.keys.map(({ name }) => name))
    if (result.list_complete || result.cursor === undefined) {
      return { keys, complete: result.list_complete } satisfies BufferListing
    }
    cursor = result.cursor
  }
  return {
    keys,
    complete: false,
    ...(cursor === undefined ? {} : { cursor }),
  } satisfies BufferListing
}

function bufferKeyGroup(key: string) {
  const day = bufferKeyDay(key)
  const group: FlushGroup | undefined = day === undefined ? undefined : { kind: 'day', start: day }
  return group
}

/** The day, week or month of a key the flush reads, or `undefined` for any other key. */
export function keyGroup(key: string) {
  return bufferKeyGroup(key) ?? periodKeyGroup(key)
}

/**
 * Listed keys grouped by day, week or month, oldest first. Keys the endpoint did not write are
 * left.
 */
export function keyGroups(keys: readonly string[]) {
  const groups = new Map<string, { group: FlushGroup; keys: string[] }>()
  for (const key of keys) {
    const group = keyGroup(key)
    if (group === undefined) continue
    const id = `${group.start}:${group.kind}`
    const listed = groups.get(id)
    if (listed === undefined) groups.set(id, { group, keys: [key] })
    else listed.keys.push(key)
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, listed]) => listed satisfies KeyGroup)
}

/** Listed buffer keys grouped by day, oldest day first. */
export function dayGroups(keys: readonly string[]) {
  return keyGroups(keys)
    .filter(({ group }) => group.kind === 'day')
    .map(({ group, keys: dayKeys }) => ({ day: group.start, keys: dayKeys }))
}

/** Whether `day` is old enough to be sent whatever its count. */
export function isAgedDay(day: string, todayEpochDay: number) {
  const dayEpochDay = usageStatisticsEpochDay(day)
  return dayEpochDay !== undefined && todayEpochDay - dayEpochDay >= FLUSH_AGED_DAY_DAYS
}

/**
 * Fewest entries a group is sent with: a recent day needs `FLUSH_MIN_DAY_ENTRIES`, an aged day
 * one; a week or month waits, whatever its count, until its last day is aged.
 */
function minimumEntries(group: FlushGroup, todayEpochDay: number) {
  const aged = isAgedDay(groupLastDay(group), todayEpochDay)
  if (group.kind === 'day') return aged ? 1 : FLUSH_MIN_DAY_ENTRIES
  return aged ? 1 : Number.POSITIVE_INFINITY
}

/**
 * Listed period keys that a call publishing a day leaves: `ready` ones belong to an ended week or
 * month and make the workflow call again; `held` ones wait for their period to end.
 */
export function waitingPeriodKeys(keys: readonly string[], todayEpochDay: number) {
  let ready = 0
  let held = 0
  for (const { group, keys: listed } of keyGroups(keys)) {
    if (listed.length >= minimumEntries(group, todayEpochDay)) ready += listed.length
    else held += listed.length
  }
  return { ready, held }
}

/**
 * How many of a day's `available` entries to send so that what stays is none or enough. When
 * fewer than enough exist, as for a small aged day, all of them go together.
 */
export function flushTake(available: number) {
  if (available <= FLUSH_MAX_ENTRIES) return available
  const left = available - FLUSH_MAX_ENTRIES
  return left < FLUSH_MIN_DAY_ENTRIES ? available - FLUSH_MIN_DAY_ENTRIES : FLUSH_MAX_ENTRIES
}

/**
 * Reads a group's entries until a flush's worth is found or the budget runs low. A key that reads
 * as nothing was flushed moments ago and is still listed, as KV lists are eventually consistent;
 * a key with a tombstone was published and only its delete failed, so it is `published`; an
 * entry that does not parse is `corrupt`.
 */
async function readGroup(store: KeyValueStore, group: KeyGroup, budget: OperationBudget) {
  const entries: ReadEntry[] = []
  const corrupt: string[] = []
  const published: string[] = []
  let next = 0
  while (next < group.keys.length && entries.length < MAX_SELECTED_ENTRIES) {
    const keys = group.keys.slice(next, next + READ_CHUNK)
    if (!budget.allows(keys.length * OPERATIONS_PER_READ)) break
    next += keys.length
    const texts = await Promise.all(keys.map(async (key) => ({ key, text: await store.get(key) })))
    const present = texts.filter(
      (read): read is { key: string; text: string } => read.text !== null,
    )
    const tombstones = await Promise.all(present.map(({ key }) => store.get(flushedKey(key))))
    present.forEach(({ key, text }, index) => {
      if (tombstones[index] !== null) {
        published.push(key)
        return
      }
      const entry = parseBufferEntry(text, group.group.start)
      if (entry === undefined) corrupt.push(key)
      else entries.push({ key, entry })
    })
  }
  return { entries, corrupt, published, unread: group.keys.length - next }
}

export interface FlushSelection {
  readonly group?: FlushGroup
  readonly entries: readonly ReadEntry[]
  readonly corrupt: readonly string[]
  readonly published: readonly string[]
  readonly remaining: number
  readonly held: number
}

/**
 * Picks the oldest group that may be sent, a day with enough entries holding accepted app events
 * or an aged one, or an ended week or month, and reads up to one flush's worth of its entries.
 * Only entries with accepted app events count toward the threshold; any others are sent along
 * with them.
 */
export async function selectEntries(
  store: KeyValueStore,
  keys: readonly string[],
  todayEpochDay: number,
  budget: OperationBudget,
) {
  let remaining = 0
  let held = 0
  const corrupt: string[] = []
  const published: string[] = []
  let chosen: { readonly group: FlushGroup; readonly entries: readonly ReadEntry[] } | undefined
  for (const group of keyGroups(keys)) {
    const minimum = minimumEntries(group.group, todayEpochDay)
    if (group.keys.length < minimum) {
      held += group.keys.length
      continue
    }
    if (chosen !== undefined || !budget.allows(OPERATIONS_PER_READ)) {
      remaining += group.keys.length
      continue
    }
    const read = await readGroup(store, group, budget)
    corrupt.push(...read.corrupt)
    published.push(...read.published)
    const appEntries = read.entries.filter(({ entry }) => hasAppEvents(entry))
    if (appEntries.length < minimum) {
      // Too few to send: the day waits for more, unless unread keys may still hold enough.
      if (read.unread > 0) remaining += read.entries.length + read.unread
      else held += read.entries.length
      continue
    }
    const available = appEntries.length + read.unread
    const take = Math.min(appEntries.length, flushTake(available))
    const others = read.entries.filter(({ entry }) => !hasAppEvents(entry))
    const entries = [...appEntries.slice(0, take), ...others].slice(0, MAX_SELECTED_ENTRIES)
    chosen = { group: group.group, entries }
    remaining += available - take
  }
  const selection: FlushSelection = { entries: [], corrupt, published, remaining, held }
  return chosen === undefined ? selection : { ...selection, ...chosen }
}

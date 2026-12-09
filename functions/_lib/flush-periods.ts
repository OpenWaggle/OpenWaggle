/**
 * Weekly and monthly totals (ADR 0044). A few app facts happen at most once per Install in a
 * UTC ISO week or a UTC month: the first `install.active` of the week (`first_this_week`) or of
 * the month (`first_this_month`), `install.new` and `install.onboarding`. Among the entries that
 * hold one of them, distinct entries of one period are distinct Installs, so the small-cell
 * rules of ./flush-totals.ts keep the guarantee they give a day when applied to a whole period.
 *
 * When the flush publishes a day, it copies only those rows of each entry into a period entry,
 * keyed `period:<week|month>:<first day>:<UUID derived from the buffer key>`. Once a period's
 * last day is as old as an aged day (`FLUSH_AGED_DAY_DAYS`), the flush adds its period entries
 * up and publishes them as `weekly.*` and `monthly.*` events filed at 12:00 UTC on the period's
 * first day.
 *
 * Every field a period publishes is left out of the daily totals, so no field of an event is
 * published for a day and for the period that contains it: the difference of the two would
 * describe the few Installs of the other days. A new Install's first-day report also keeps its
 * context fields and country out of the day for every event, since `weekly.install.new`
 * publishes them for the same Installs.
 */
import { USAGE_STATISTICS_CONTEXT_FIELDS } from '../../src/shared/usage-statistics/contract'
import { usageStatisticsEpochDay } from '../../src/shared/usage-statistics/validation'
import { type BufferEntry, bufferExpiration, COUNT_FIELD, type CountRow } from './buffer-entry'
import { MS_PER_DAY } from './time'

export const PERIOD_KEY_PREFIX = 'period:'
export const PERIOD_KINDS = ['week', 'month'] as const
export type PeriodKind = (typeof PERIOD_KINDS)[number]

/** A day's buffer entries, or one week's or month's period entries. */
export interface FlushGroup {
  readonly kind: 'day' | PeriodKind
  /** The day, or the first day of the period, as `YYYY-MM-DD`. */
  readonly start: string
}

export const WEEKLY_PREFIX = 'weekly.'
export const MONTHLY_PREFIX = 'monthly.'

const ACTIVE = 'install.active'
const NEW = 'install.new'
const ONBOARDING = 'install.onboarding'
const TRUE = 'true'
const FIRST_THIS_WEEK = 'first_this_week'
const FIRST_THIS_MONTH = 'first_this_month'
const INSTALL_AGE = 'install_age'
/** `install.active` fields only the periods publish. */
const PERIOD_ACTIVE_FIELDS: ReadonlySet<string> = new Set([
  FIRST_THIS_WEEK,
  FIRST_THIS_MONTH,
  INSTALL_AGE,
])

/** The request context and country, which `weekly.install.new` publishes for the same installs. */
const CONTEXT_FIELDS: ReadonlySet<string> = new Set([
  'country',
  ...Object.keys(USAGE_STATISTICS_CONTEXT_FIELDS),
])

const DAYS_PER_WEEK = 7
/** 1 January 1970, epoch day 0, was a Thursday: three days after a Monday. */
const MONDAY_OFFSET_FROM_EPOCH = 3
const ISO_DAY_LENGTH = 10
const MONTH_PREFIX_LENGTH = 8
const FIRST_OF_MONTH = '01'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PERIOD_KEY = new RegExp(
  `^${PERIOD_KEY_PREFIX}(?<kind>week|month):(?<start>\\d{4}-\\d{2}-\\d{2}):${UUID}$`,
  'u',
)

function dayOf(epochDay: number) {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, ISO_DAY_LENGTH)
}

function isPeriodKind(value: string | undefined): value is PeriodKind {
  return value === 'week' || value === 'month'
}

/** The first day of the UTC ISO week or month that contains `day`. */
export function periodStart(kind: PeriodKind, day: string) {
  if (kind === 'month') return `${day.slice(0, MONTH_PREFIX_LENGTH)}${FIRST_OF_MONTH}`
  const epochDay = usageStatisticsEpochDay(day) ?? 0
  const sinceMonday =
    (((epochDay + MONDAY_OFFSET_FROM_EPOCH) % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK
  return dayOf(epochDay - sinceMonday)
}

/** Whether `start` is where a period of `kind` begins. */
function isPeriodStart(kind: PeriodKind, start: string) {
  return usageStatisticsEpochDay(start) !== undefined && periodStart(kind, start) === start
}

/** The last day of a group: the day itself, or the period's Sunday or last day of the month. */
export function groupLastDay(group: FlushGroup) {
  const epochDay = usageStatisticsEpochDay(group.start) ?? 0
  if (group.kind === 'day') return group.start
  if (group.kind === 'week') return dayOf(epochDay + DAYS_PER_WEEK - 1)
  const next = new Date(epochDay * MS_PER_DAY)
  next.setUTCMonth(next.getUTCMonth() + 1)
  return dayOf(next.getTime() / MS_PER_DAY - 1)
}

/**
 * When the entries of a group, and their tombstones, expire: as long after the group's last day
 * as a buffer entry outlives its day, so a late report of that day still finds its period.
 */
export function groupExpiration(group: FlushGroup) {
  return bufferExpiration(groupLastDay(group))
}

export function periodKey(kind: PeriodKind, start: string, uuid: string) {
  return `${PERIOD_KEY_PREFIX}${kind}:${start}:${uuid}`
}

/** The period of a period key, or `undefined` for a key the flush did not write. */
export function periodKeyGroup(key: string) {
  const { kind, start } = PERIOD_KEY.exec(key)?.groups ?? {}
  if (!isPeriodKind(kind) || start === undefined || !isPeriodStart(kind, start)) return undefined
  const group: FlushGroup = { kind, start }
  return group
}

export function sameGroup(left: FlushGroup, right: FlushGroup) {
  return left.kind === right.kind && left.start === right.start
}

function hasRow(entry: BufferEntry, event: string, field: string, value: string) {
  return entry.counts.some(
    ([rowEvent, rowField, rowValue]) =>
      rowEvent === event && rowField === field && rowValue === value,
  )
}

/**
 * Whether a row belongs to a period only, never to the daily totals. `weekly.install.new`
 * publishes the context fields and country of a new install's first-day report, so every event
 * of that report keeps them out of its day: a day's breakdown of any of its events could
 * otherwise be subtracted from the week's.
 */
function isPeriodOnlyRow([event, field]: CountRow, firstDay: boolean) {
  if (firstDay && CONTEXT_FIELDS.has(field)) return true
  if (event === ACTIVE) return PERIOD_ACTIVE_FIELDS.has(field)
  if (event === NEW || event === ONBOARDING) return field !== COUNT_FIELD
  return false
}

/** The entry as its day publishes it: without the fields only a week or month publishes. */
export function dailyEntry(entry: BufferEntry) {
  const firstDay = entry.counts.some(([event]) => event === NEW)
  const daily: BufferEntry = {
    ...entry,
    counts: entry.counts.filter((row) => !isPeriodOnlyRow(row, firstDay)),
  }
  return daily
}

function renamed(prefix: string, [event, field, value, count]: CountRow) {
  const row: CountRow = [`${prefix}${event}`, field, value, count]
  return row
}

function weekRows(entry: BufferEntry) {
  const rows: CountRow[] = []
  if (hasRow(entry, ACTIVE, FIRST_THIS_WEEK, TRUE)) {
    rows.push([ACTIVE, COUNT_FIELD, '1', 1])
    rows.push(...entry.counts.filter(([event, field]) => event === ACTIVE && field === INSTALL_AGE))
  }
  rows.push(...entry.counts.filter(([event]) => event === NEW))
  rows.push(
    ...entry.counts.filter(
      ([event, field]) =>
        event === ONBOARDING && (field === COUNT_FIELD || !CONTEXT_FIELDS.has(field)),
    ),
  )
  return rows.map((row) => renamed(WEEKLY_PREFIX, row))
}

function monthRows(entry: BufferEntry) {
  if (!hasRow(entry, ACTIVE, FIRST_THIS_MONTH, TRUE)) return []
  return [renamed(MONTHLY_PREFIX, [ACTIVE, COUNT_FIELD, '1', 1])]
}

/**
 * The period entries an Install's day adds to its week and month, each a buffer entry of the
 * period's first day holding the published rows: `weekly.install.active` (its count and
 * `install_age`) on the first active day of the week, `weekly.install.new` and
 * `weekly.install.onboarding`, and `monthly.install.active` (its count only) on the first
 * active day of the month. The monthly total publishes no breakdown, because its Installs
 * overlap the weeks' and the two breakdowns could be subtracted.
 */
export function periodEntries(entry: BufferEntry) {
  const entries: { readonly kind: PeriodKind; readonly entry: BufferEntry }[] = []
  for (const [kind, rows] of [
    ['week', weekRows(entry)],
    ['month', monthRows(entry)],
  ] as const) {
    if (rows.length > 0) {
      entries.push({ kind, entry: { day: periodStart(kind, entry.day), counts: rows, sums: [] } })
    }
  }
  return entries
}

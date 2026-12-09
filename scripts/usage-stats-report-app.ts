/**
 * App numbers of the usage statistics report, worked out from the published totals. The flush
 * publishes a breakdown only when at least 5 install-days contributed to each side of it
 * (functions/_lib/flush-totals.ts), so at a small install base most days carry event totals only.
 * Weekly and monthly actives, onboarding steps and install ages come from the weekly and monthly
 * totals (functions/_lib/flush-periods.ts), whose event totals are exact at any size; for weeks
 * and months published before those existed, they are worked out from the days, exactly or as a
 * range.
 */
import { COUNT_FIELD } from '../functions/_lib/buffer-entry'
import { MONTHLY_PREFIX, WEEKLY_PREFIX } from '../functions/_lib/flush-periods'
import { OTHER_VALUE } from '../functions/_lib/flush-totals'
import { BUFFERED_REQUESTS_EVENT_NAME } from '../functions/_lib/request-log'
import type { AppTotal } from './usage-stats-report-queries'

const ACTIVE = 'install.active'
const NEW = 'install.new'
const ONBOARDING = 'install.onboarding'
const MONTH_LENGTH = 7
const TRUE = 'true'
export const ONBOARDING_STEPS = [
  'provider_within_first_day',
  'project_within_first_day',
  'run_within_first_day',
] as const
export const INSTALL_AGES = ['0-7d', '8-30d', '31-90d', '91-365d', '>365d'] as const

/** One day's published totals, by event, field and value. */
export class DayTotals {
  private readonly totals = new Map<string, number>()
  private readonly fields = new Map<string, Set<string>>()

  readonly day: string

  constructor(day: string) {
    this.day = day
  }

  add(total: AppTotal) {
    const key = JSON.stringify([total.event, total.field, total.value])
    this.totals.set(key, (this.totals.get(key) ?? 0) + total.total)
    const field = JSON.stringify([total.event, total.field])
    this.fields.set(field, new Set([...(this.fields.get(field) ?? []), total.value]))
  }

  /** How many times `event` happened that day: always published. */
  count(event: string) {
    return this.totals.get(JSON.stringify([event, COUNT_FIELD, '1'])) ?? 0
  }

  /** The published values of `field`, largest first, `(other)` included. */
  values(event: string, field: string) {
    return [...(this.fields.get(JSON.stringify([event, field])) ?? [])]
      .map((value) => [value, this.totals.get(JSON.stringify([event, field, value])) ?? 0] as const)
      .sort(([, left], [, right]) => right - left)
  }

  /**
   * How many of the day's `event`s had `value` in `field`, or `undefined` when the flush withheld
   * it: the breakdown was dropped, or the value may hide in `(other)`.
   */
  breakdown(event: string, field: string, value: string) {
    if (this.count(event) === 0) return 0
    const published = this.totals.get(JSON.stringify([event, field, value]))
    if (published !== undefined) return published
    const values = this.fields.get(JSON.stringify([event, field]))
    return values === undefined || values.has(OTHER_VALUE) ? undefined : 0
  }
}

/** Every day's totals, or every period's by its first day, oldest first. */
export function dayTotals(totals: readonly AppTotal[]) {
  const days = new Map<string, DayTotals>()
  for (const total of totals) {
    const day = days.get(total.day) ?? new DayTotals(total.day)
    day.add(total)
    days.set(total.day, day)
  }
  return [...days.values()].sort((left, right) => left.day.localeCompare(right.day))
}

/** The daily line of the report. */
export function dailyNumbers(day: DayTotals) {
  return {
    day: day.day,
    reporting: day.count(BUFFERED_REQUESTS_EVENT_NAME),
    active: day.count(ACTIVE),
    newInstalls: day.count('install.new'),
    onboarded: day.count(ONBOARDING),
    opens: day.count('app.opened'),
    runs: day.count('run.finished'),
    updates: day.count('update.installed'),
  }
}

/** A count that is exact, or only known to lie in a range. */
export interface Estimate {
  readonly low: number
  readonly high: number
}

/** Sums `value` of a breakdown over days, or `undefined` when any day withheld it. */
function sumBreakdown(days: readonly DayTotals[], event: string, field: string, value: string) {
  let sum = 0
  for (const day of days) {
    const count = day.breakdown(event, field, value)
    if (count === undefined) return undefined
    sum += count
  }
  return sum
}

/**
 * Distinct installs that ran at least one run in a period. Each sends `first_this_week` (or
 * `first_this_month`) once per period, so their `true` count is exact. When a day withheld it,
 * the count lies between the busiest day and the sum of the days.
 */
export function periodActives(days: readonly DayTotals[], firstField: string) {
  const exact = sumBreakdown(days, ACTIVE, firstField, TRUE)
  if (exact !== undefined) return { low: exact, high: exact } satisfies Estimate
  const counts = days.map((day) => day.count(ACTIVE))
  return { low: Math.max(0, ...counts), high: counts.reduce((sum, count) => sum + count, 0) }
}

/** Distinct installs that sent statistics at all in a period, which `endpoint.requests` counts per day. */
export function periodReporting(days: readonly DayTotals[]) {
  const counts = days.map((day) => day.count(BUFFERED_REQUESTS_EVENT_NAME))
  const estimate: Estimate = {
    low: Math.max(0, ...counts),
    high: counts.reduce((sum, count) => sum + count, 0),
  }
  return estimate
}

/** Installs whose first day ended in the period, and how many did each step that day. */
export function periodOnboarding(days: readonly DayTotals[]) {
  const steps = ONBOARDING_STEPS.map(
    (step) => [step, sumBreakdown(days, ONBOARDING, step, TRUE)] as const,
  )
  return {
    installs: days.reduce((sum, day) => sum + day.count(ONBOARDING), 0),
    steps: new Map(steps),
  }
}

/**
 * Active install-days by install age. An age is `undefined` when any day withheld it; the
 * result is `undefined` when every age was withheld.
 */
export function periodInstallAges(days: readonly DayTotals[]) {
  const ages = INSTALL_AGES.map(
    (age) => [age, sumBreakdown(days, ACTIVE, 'install_age', age)] as const,
  )
  return ages.every(([, count]) => count === undefined) ? undefined : new Map(ages)
}

function isPeriodEvent(event: string) {
  return event.startsWith(WEEKLY_PREFIX) || event.startsWith(MONTHLY_PREFIX)
}

/** The daily totals, and the weekly totals by Monday and monthly ones by `YYYY-MM`, apart. */
export function reportTotals(totals: readonly AppTotal[]) {
  const ofPrefix = (prefix: string) =>
    dayTotals(totals.filter((total) => total.event.startsWith(prefix)))
  return {
    days: dayTotals(totals.filter((total) => !isPeriodEvent(total.event))),
    weeks: new Map(ofPrefix(WEEKLY_PREFIX).map((week) => [week.day, week])),
    months: new Map(
      ofPrefix(MONTHLY_PREFIX).map((month) => [month.day.slice(0, MONTH_LENGTH), month]),
    ),
  }
}

/** Weekly actives: the week's own total when published, otherwise worked out from its days. */
export function weekActives(week: DayTotals | undefined, days: readonly DayTotals[]) {
  const count = week?.count(`${WEEKLY_PREFIX}${ACTIVE}`) ?? 0
  if (count > 0) return { low: count, high: count } satisfies Estimate
  return periodActives(days, 'first_this_week')
}

/** Monthly actives: the month's own total when published, otherwise worked out from its days. */
export function monthActives(month: DayTotals | undefined, days: readonly DayTotals[]) {
  const count = month?.count(`${MONTHLY_PREFIX}${ACTIVE}`) ?? 0
  if (count > 0) return { low: count, high: count } satisfies Estimate
  return periodActives(days, 'first_this_month')
}

/** Onboarding steps of the installs whose first day ended in the week. */
export function weekOnboarding(week: DayTotals | undefined, days: readonly DayTotals[]) {
  const event = `${WEEKLY_PREFIX}${ONBOARDING}`
  if (week === undefined || week.count(event) === 0) return periodOnboarding(days)
  const steps = ONBOARDING_STEPS.map((step) => [step, week.breakdown(event, step, TRUE)] as const)
  return { installs: week.count(event), steps: new Map(steps) }
}

/** Weekly actives by install age on their first active day of the week. */
export function weekInstallAges(week: DayTotals | undefined, days: readonly DayTotals[]) {
  const event = `${WEEKLY_PREFIX}${ACTIVE}`
  if (week === undefined || week.count(event) === 0) return periodInstallAges(days)
  const ages = INSTALL_AGES.map((age) => [age, week.breakdown(event, 'install_age', age)] as const)
  return ages.every(([, count]) => count === undefined) ? undefined : new Map(ages)
}

/** The week's new installs by `os` or `country`, as published, largest first. */
export function weekNewInstalls(week: DayTotals | undefined, field: string) {
  return week?.values(`${WEEKLY_PREFIX}${NEW}`, field) ?? []
}

/** How the installs whose first day ended in the week heard about OpenWaggle, as published. */
export function weekHeardFrom(week: DayTotals | undefined) {
  return week?.values(`${WEEKLY_PREFIX}${ONBOARDING}`, 'heard_from') ?? []
}

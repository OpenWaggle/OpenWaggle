/** Plain-text tables and periods for the usage statistics report (./usage-stats-report.ts). */
import type { Estimate } from './usage-stats-report-app'

const MS_PER_DAY = 86_400_000
const DAYS_PER_WEEK = 7
/** `Date#getUTCDay` of a Monday. */
const MONDAY = 1
const MONTH_LENGTH = 7
const ISO_DAY_LENGTH = 10
const COLUMN_GAP = '  '

function epochDay(day: string) {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / MS_PER_DAY)
}

function dayOf(epoch: number) {
  return new Date(epoch * MS_PER_DAY).toISOString().slice(0, ISO_DAY_LENGTH)
}

/** The Monday that starts the ISO week of `day`, as the app's `first_this_week` counts weeks. */
export function weekOf(day: string) {
  const epoch = epochDay(day)
  const weekday = new Date(epoch * MS_PER_DAY).getUTCDay()
  return dayOf(epoch - ((weekday - MONDAY + DAYS_PER_WEEK) % DAYS_PER_WEEK))
}

export function monthOf(day: string) {
  return day.slice(0, MONTH_LENGTH)
}

/** Items grouped by a key, in the order the keys first appear. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const name = key(item)
    groups.set(name, [...(groups.get(name) ?? []), item])
  }
  return groups
}

/** `3` when exact, `3-7` when only the range is known. */
export function estimate(value: Estimate) {
  return value.low === value.high ? String(value.low) : `${String(value.low)}-${String(value.high)}`
}

/** A count, or `withheld` when the flush did not publish it. */
export function maybe(value: number | undefined) {
  return value === undefined ? 'withheld' : String(value)
}

/** A left-aligned text table with a header row. */
export function table(headers: readonly string[], rows: readonly (readonly string[])[]) {
  if (rows.length === 0) return ['  (no data)']
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)),
  )
  const line = (cells: readonly string[]) =>
    `  ${cells
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join(COLUMN_GAP)
      .trimEnd()}`
  return [line(headers), ...rows.map(line)]
}

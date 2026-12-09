import { describe, expect, it } from 'vitest'
import type { BufferEntry } from '../buffer-entry'
import {
  dailyEntry,
  groupLastDay,
  periodEntries,
  periodKey,
  periodKeyGroup,
  periodStart,
} from '../flush-periods'
import { testUuid } from './test-support'

/** A Wednesday whose ISO week, 21 to 27 September 2026, and month have both ended and aged. */
const DAY = '2026-09-23'
const WEEK = '2026-09-21'
const MONTH = '2026-09-01'

describe('periods', () => {
  it('finds the ISO week and the month of a day, and their last days', () => {
    expect(periodStart('week', DAY)).toBe(WEEK)
    expect(periodStart('week', WEEK)).toBe(WEEK)
    expect(periodStart('week', '2026-09-27')).toBe(WEEK)
    expect(periodStart('week', '2027-01-01')).toBe('2026-12-28')
    expect(periodStart('month', DAY)).toBe(MONTH)
    expect(groupLastDay({ kind: 'week', start: WEEK })).toBe('2026-09-27')
    expect(groupLastDay({ kind: 'month', start: '2028-02-01' })).toBe('2028-02-29')
    expect(groupLastDay({ kind: 'day', start: DAY })).toBe(DAY)
  })

  it('reads only period keys the flush writes', () => {
    expect(periodKeyGroup(periodKey('week', WEEK, testUuid(1)))).toEqual({
      kind: 'week',
      start: WEEK,
    })
    expect(periodKeyGroup(periodKey('month', MONTH, testUuid(1)))).toEqual({
      kind: 'month',
      start: MONTH,
    })
    expect(periodKeyGroup(periodKey('week', DAY, testUuid(1)))).toBeUndefined()
    expect(periodKeyGroup(periodKey('month', DAY, testUuid(1)))).toBeUndefined()
    expect(periodKeyGroup(`period:year:${WEEK}:${testUuid(1)}`)).toBeUndefined()
    expect(periodKeyGroup(`buf:${DAY}:${testUuid(1)}`)).toBeUndefined()
  })

  it('moves the once-per-period fields out of the day and into its week and month', () => {
    const entry: BufferEntry = {
      day: DAY,
      counts: [
        ['install.active', '_count', '1', 1],
        ['install.active', 'first_this_week', 'true', 1],
        ['install.active', 'first_this_month', 'true', 1],
        ['install.active', 'install_age', '0-7d', 1],
        ['install.active', 'os', 'darwin', 1],
        ['install.new', '_count', '1', 1],
        ['install.new', 'os', 'darwin', 1],
        ['install.onboarding', '_count', '1', 1],
        ['install.onboarding', 'os', 'darwin', 1],
        ['install.onboarding', 'run_within_first_day', 'true', 1],
        ['run.finished', '_count', '1', 1],
      ],
      sums: [['run.finished', 'duration_s', 10, 1]],
    }

    expect(dailyEntry(entry)).toEqual({
      day: DAY,
      counts: [
        ['install.active', '_count', '1', 1],
        ['install.new', '_count', '1', 1],
        ['install.onboarding', '_count', '1', 1],
        ['run.finished', '_count', '1', 1],
      ],
      sums: [['run.finished', 'duration_s', 10, 1]],
    })
    expect(periodEntries(entry)).toEqual([
      {
        kind: 'week',
        entry: {
          day: WEEK,
          counts: [
            ['weekly.install.active', '_count', '1', 1],
            ['weekly.install.active', 'install_age', '0-7d', 1],
            ['weekly.install.new', '_count', '1', 1],
            ['weekly.install.new', 'os', 'darwin', 1],
            ['weekly.install.onboarding', '_count', '1', 1],
            ['weekly.install.onboarding', 'run_within_first_day', 'true', 1],
          ],
          sums: [],
        },
      },
      {
        kind: 'month',
        entry: { day: MONTH, counts: [['monthly.install.active', '_count', '1', 1]], sums: [] },
      },
    ])
  })

  it('never publishes a field of a first-day report for both a day and its week', () => {
    const entry: BufferEntry = {
      day: DAY,
      counts: [
        ['install.active', '_count', '1', 1],
        ['install.active', 'first_this_week', 'true', 1],
        ['install.active', 'install_age', '0-7d', 1],
        ['install.new', '_count', '1', 1],
        ['install.onboarding', '_count', '1', 1],
        ...['os', 'version', 'arch', 'build_channel', 'update_channel', 'country'].flatMap(
          (field) =>
            ['install.new', 'install.onboarding'].map(
              (event) => [event, field, 'x', 1] satisfies BufferEntry['counts'][number],
            ),
        ),
        ['install.onboarding', 'run_within_first_day', 'true', 1],
        ['install.onboarding', 'heard_from', 'reddit', 1],
      ],
      sums: [],
    }
    const firstDayEvents = new Set(['install.new', 'install.onboarding'])
    const fields = (rows: readonly (readonly [string, string, string, number])[]) =>
      new Set(
        rows
          .filter(([, field]) => field !== '_count')
          .map(([event, field]) => `${firstDayEvents.has(event) ? 'first-day' : event}:${field}`),
      )
    const daily = fields(dailyEntry(entry).counts)
    const weekly = fields(
      periodEntries(entry).flatMap((period) =>
        period.entry.counts.map(
          ([event, ...rest]) => [event.replace(/^(weekly|monthly)\./u, ''), ...rest] as const,
        ),
      ),
    )

    expect([...daily].filter((field) => weekly.has(field))).toEqual([])
    expect(daily).toEqual(new Set())
  })

  it('keeps the context of a first-day report out of the day for every event', () => {
    const context = (event: string) =>
      ['os', 'version', 'arch', 'build_channel', 'update_channel', 'country'].map(
        (field) => [event, field, 'x', 1] satisfies BufferEntry['counts'][number],
      )
    const firstDay: BufferEntry = {
      day: DAY,
      counts: [
        ['install.new', '_count', '1', 1],
        ...context('install.new'),
        ['app.opened', '_count', '1', 1],
        ...context('app.opened'),
        ['install.active', '_count', '1', 1],
        ...context('install.active'),
        ['run.finished', '_count', '1', 1],
        ['run.finished', 'provider', 'anthropic', 1],
        ...context('run.finished'),
      ],
      sums: [['run.finished', 'duration_s', 10, 1]],
    }
    const later: BufferEntry = {
      ...firstDay,
      counts: firstDay.counts.filter(([event]) => event !== 'install.new'),
    }

    expect(dailyEntry(firstDay)).toEqual({
      day: DAY,
      counts: [
        ['install.new', '_count', '1', 1],
        ['app.opened', '_count', '1', 1],
        ['install.active', '_count', '1', 1],
        ['run.finished', '_count', '1', 1],
        ['run.finished', 'provider', 'anthropic', 1],
      ],
      sums: [['run.finished', 'duration_s', 10, 1]],
    })
    expect(dailyEntry(later)).toEqual(later)
  })

  it('adds nothing to a week or month the day is not the first active day of', () => {
    const entry: BufferEntry = {
      day: DAY,
      counts: [
        ['install.active', '_count', '1', 1],
        ['install.active', 'first_this_week', 'false', 1],
        ['install.active', 'first_this_month', 'false', 1],
        ['install.active', 'install_age', '8-30d', 1],
      ],
      sums: [],
    }
    expect(periodEntries(entry)).toEqual([])
  })
})

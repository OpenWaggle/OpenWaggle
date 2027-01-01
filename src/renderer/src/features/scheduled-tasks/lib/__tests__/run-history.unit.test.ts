import type { ScheduledTaskRun } from '@shared/types/scheduled-task'
import { describe, expect, it } from 'vitest'
import { scheduledTaskRun } from '@/test-utils/scheduled-task-fixtures'
import {
  countRunHistory,
  filterRunHistory,
  foldQuietStreaks,
  pageRunHistory,
  RUN_HISTORY_PAGE_SIZE,
} from '../run-history'
import { formatTimeRange } from '../task-format'

function skipped(id: string, reason: NonNullable<ScheduledTaskRun['reason']>) {
  return scheduledTaskRun({ id, status: 'skipped', reason })
}
const started = (id: string) => scheduledTaskRun({ id, status: 'started' })
const failed = (id: string) =>
  scheduledTaskRun({ id, status: 'failed', reason: 'model-unavailable' })

function shape(runs: readonly ScheduledTaskRun[]) {
  return foldQuietStreaks(runs).map((entry) =>
    entry.kind === 'streak' ? `streak(${entry.runs.map((run) => run.id).join(',')})` : entry.run.id,
  )
}

describe('foldQuietStreaks', () => {
  it('folds 2 or more consecutive Skipped runs that share a reason', () => {
    expect(
      shape([
        started('a'),
        skipped('b', 'wake-check-idle'),
        skipped('c', 'wake-check-idle'),
        skipped('d', 'wake-check-idle'),
        started('e'),
      ]),
    ).toEqual(['a', 'streak(b,c,d)', 'e'])
  })

  it.each([
    ['one Skipped run', [started('a'), skipped('b', 'session-busy'), started('c')]],
    [
      'Skipped runs with different reasons',
      [skipped('a', 'session-busy'), skipped('b', 'wake-check-idle')],
    ],
    ['Started runs', [started('a'), started('b')]],
    ['Failed runs', [failed('a'), failed('b')]],
    [
      'a broken Wake check, which is an anomaly',
      [skipped('a', 'wake-check-failed'), skipped('b', 'wake-check-failed')],
    ],
  ])('leaves %s as single runs', (_name, runs) => {
    expect(shape(runs)).toEqual(runs.map((run) => run.id))
  })

  it('never folds across another run, and folds each reason on its own', () => {
    expect(
      shape([
        skipped('a', 'session-busy'),
        skipped('b', 'session-busy'),
        skipped('c', 'wake-check-idle'),
        skipped('d', 'wake-check-idle'),
        failed('e'),
        skipped('f', 'wake-check-idle'),
        skipped('g', 'wake-check-idle'),
      ]),
    ).toEqual(['streak(a,b)', 'streak(c,d)', 'e', 'streak(f,g)'])
  })

  it('keys a streak by its oldest run, so a newer skip does not close an open band', () => {
    const [streak] = foldQuietStreaks([
      skipped('new', 'session-busy'),
      skipped('old', 'session-busy'),
    ])
    expect(streak?.key).toBe('old')
  })

  it('returns no entries for no runs', () => {
    expect(foldQuietStreaks([])).toEqual([])
  })
})

describe('filterRunHistory', () => {
  const runs = [
    started('a'),
    skipped('b', 'wake-check-idle'),
    skipped('c', 'wake-check-idle'),
    failed('d'),
    skipped('e', 'session-busy'),
  ]
  const entries = foldQuietStreaks(runs)

  it('counts every status', () => {
    expect(countRunHistory(runs)).toEqual({ all: 5, started: 1, failed: 1, skipped: 3 })
  })

  it.each([
    ['all', ['a', 'streak(b,c)', 'd', 'e']],
    ['started', ['a']],
    ['failed', ['d']],
    ['skipped', ['streak(b,c)', 'e']],
  ] as const)('filters by %s after folding', (filter, expected) => {
    expect(
      filterRunHistory(entries, filter).map((entry) =>
        entry.kind === 'streak'
          ? `streak(${entry.runs.map((run) => run.id).join(',')})`
          : entry.run.id,
      ),
    ).toEqual(expected)
  })

  // Folding first keeps a band true to the list: these two skips are not adjacent in the history.
  it('does not fold skips that only the filter makes adjacent', () => {
    const apart = foldQuietStreaks([
      skipped('a', 'session-busy'),
      started('b'),
      skipped('c', 'session-busy'),
    ])
    expect(filterRunHistory(apart, 'skipped')).toHaveLength(2)
  })
})

describe('pageRunHistory', () => {
  it('shows a page of entries and counts the runs beyond it, a streak as all its runs', () => {
    const runs = [
      ...Array.from({ length: RUN_HISTORY_PAGE_SIZE }, (_, index) => started(`s${String(index)}`)),
      skipped('x', 'session-busy'),
      skipped('y', 'session-busy'),
      started('z'),
    ]
    const entries = foldQuietStreaks(runs)
    const first = pageRunHistory(entries, 1)
    expect(first.visible).toHaveLength(RUN_HISTORY_PAGE_SIZE)
    expect(first.hiddenRuns).toBe(3)
    expect(pageRunHistory(entries, 2)).toMatchObject({ hiddenRuns: 0 })
  })
})

describe('formatTimeRange', () => {
  it('names the offset once when both ends share a day and an offset', () => {
    const range = formatTimeRange(
      Date.parse('2026-10-26T07:30:02Z'),
      Date.parse('2026-10-26T09:30:01Z'),
      'Europe/Madrid',
    )
    expect(range).toMatch(/^8:30:02 AM – 10:30:01 AM GMT\+1$/)
  })

  it('shows each end in full when the range crosses midnight', () => {
    const range = formatTimeRange(
      Date.parse('2026-10-26T22:30:00Z'),
      Date.parse('2026-10-27T00:30:00Z'),
      'UTC',
    )
    expect(range).toMatch(/Oct 26, 2026.*10:30:00 PM GMT.* – Oct 27, 2026.*12:30:00 AM GMT/)
  })

  it('names both offsets when clocks go back inside the range', () => {
    // 2:30 exists twice on 2026-10-25 in Madrid: GMT+2, then GMT+1.
    const range = formatTimeRange(
      Date.parse('2026-10-25T00:30:00Z'),
      Date.parse('2026-10-25T01:30:00Z'),
      'Europe/Madrid',
    )
    expect(range).toBe('2:30:00 AM GMT+2 – 2:30:00 AM GMT+1')
  })
})

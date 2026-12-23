import type { UsageCostLayoutProject } from '@shared/types/usage-cost'
import { describe, expect, it } from 'vitest'
import {
  chartBars,
  chartSeries,
  EMPTY_BUCKET,
  OTHER_SERIES_KEY,
  presentTicks,
  projectKey,
} from '../usage-cost-projects'

const DAY_MS = 86_400_000

function daysFrom(start: string, count: number) {
  const first = Date.parse(`${start}T12:00:00Z`)
  return Array.from({ length: count }, (_, index) =>
    new Date(first + index * DAY_MS).toISOString().slice(0, 10),
  )
}

function project(label: string, cost: number, day: string) {
  const spent = { ...EMPTY_BUCKET, recordedCostUsd: cost }
  const result: UsageCostLayoutProject = {
    ...spent,
    projectPath: `/p/${label}`,
    projectLabel: label,
    detail: null,
    sessionCount: 1,
    worktreeCount: 0,
    days: [{ ...spent, day }],
  }
  return result
}

describe('chartBars', () => {
  it('draws a bar per day up to 120 days, and a bar per week past that', () => {
    expect(chartBars(daysFrom('2026-01-01', 120))).toHaveLength(120)

    const weeks = chartBars(daysFrom('2026-01-01', 130))
    expect(weeks).toHaveLength(19)
    expect(weeks[0]).toMatchObject({ key: '2026-01-01', days: daysFrom('2026-01-01', 7) })
    expect(weeks[0]?.label).toMatch(/^Week of /)
    // The last week holds the days left over.
    expect(weeks.at(-1)?.days).toEqual(daysFrom('2026-05-07', 4))
  })
})

describe('chartSeries', () => {
  it('gives the six largest projects a layer each and stacks the rest as one', () => {
    const day = '2026-01-01'
    const projects = [1, 2, 3, 4, 5, 6, 7, 8].map((cost) => project(`p${cost}`, cost, day))
    const series = chartSeries(projects, chartBars([day]), 'cost')

    expect(series.map((layer) => layer.label)).toEqual([
      'p8',
      'p7',
      'p6',
      'p5',
      'p4',
      'p3',
      '2 other projects',
    ])
    expect(series.at(-1)).toMatchObject({ key: OTHER_SERIES_KEY, values: [3] })
  })
})

describe('presentTicks', () => {
  it('drops ticks whose project left the range, so the page shows every project instead of zeros', () => {
    const shown = [project('alpha', 1, '2026-01-01'), project('beta', 2, '2026-01-01')]
    const alpha = projectKey('/p/alpha')
    expect(presentTicks([alpha, projectKey('/p/gone')], shown)).toEqual([alpha])
    expect(presentTicks([projectKey('/p/gone')], shown)).toEqual([])
  })
})

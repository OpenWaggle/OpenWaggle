import type { UsageStatisticsEvent } from '@shared/usage-statistics/contract'
import {
  usageStatisticsEpochDay,
  validateUsageStatisticsEvent,
} from '@shared/usage-statistics/validation'
import { describe, expect, it } from 'vitest'
import {
  INITIAL_USAGE_STATISTICS_HOST_STATE,
  type UsageStatisticsInstallState,
} from '../usage-statistics-host-state'
import {
  applyUsageStatisticsObservation,
  EMPTY_USAGE_STATISTICS_DAY,
  type UsageStatisticsDay,
  type UsageStatisticsObservation,
} from '../usage-statistics-observations'
import { buildUsageStatisticsDayReport } from '../usage-statistics-report'

const TODAY = '2026-10-02'
const TODAY_EPOCH_DAY = usageStatisticsEpochDay(TODAY) ?? 0

function day(observations: readonly UsageStatisticsObservation[]) {
  return observations.reduce<UsageStatisticsDay>(
    applyUsageStatisticsObservation,
    EMPTY_USAGE_STATISTICS_DAY,
  )
}

function install(overrides: Partial<UsageStatisticsInstallState> = {}) {
  return { ...INITIAL_USAGE_STATISTICS_HOST_STATE.install, ...overrides }
}

function expectValidEvents(events: readonly UsageStatisticsEvent[]) {
  for (const event of events) {
    expect(validateUsageStatisticsEvent(event, TODAY_EPOCH_DAY)).toEqual({ ok: true, value: event })
  }
}

describe('Usage statistics day report with visualizations (ADR 0111)', () => {
  it('reports each shown visualization after the Run events, valid for the endpoint (ADR 0111)', () => {
    const observations = day([
      { kind: 'run-compacted', mechanism: 'native' },
      {
        kind: 'visualization-shown',
        properties: { outcome: 'ended', end_reason: 'unresponsive', skill_version: '1' },
      },
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          libraries: ['d3'],
          packages: ['d3@7.9.0'],
          skill_version: '1',
        },
      },
    ])

    const { events } = buildUsageStatisticsDayReport({
      day: TODAY,
      observations,
      install: install({ firstSeenDay: '2026-09-01', newReported: true, onboardingReported: true }),
    })

    expect(events.map((event) => event.name)).toEqual([
      'run.compacted',
      'visualization.shown',
      'visualization.shown',
    ])
    expect(events[1]?.properties).toEqual({
      outcome: 'ended',
      end_reason: 'unresponsive',
      skill_version: '1',
    })
    expectValidEvents(events)
  })

  it('reports a day that only showed visualizations, without install.active', () => {
    const { events } = buildUsageStatisticsDayReport({
      day: TODAY,
      observations: day([
        { kind: 'visualization-shown', properties: { outcome: 'ok', skill_version: '1' } },
      ]),
      install: install({ firstSeenDay: '2026-09-01', newReported: true, onboardingReported: true }),
    })

    expect(events.map((event) => event.name)).toEqual(['visualization.shown'])
  })
})

import { describe, expect, it } from 'vitest'
import {
  applyUsageStatisticsObservation,
  EMPTY_USAGE_STATISTICS_DAY,
} from '../../domain/usage-statistics/usage-statistics-observations'
import {
  decodeUsageStatisticsGuiSpool,
  EMPTY_USAGE_STATISTICS_GUI_SPOOL,
} from '../usage-statistics-state-schema'

describe('the GUI observations file with visualizations (ADR 0111)', () => {
  it('round-trips a day with shown visualizations', () => {
    const day = applyUsageStatisticsObservation(EMPTY_USAGE_STATISTICS_DAY, {
      kind: 'visualization-shown',
      properties: {
        outcome: 'errors',
        failure_kinds: ['script-error'],
        packages: ['d3@7.9.0'],
        skill_version: '1',
      },
    })
    const spool = { ...EMPTY_USAGE_STATISTICS_GUI_SPOOL, days: { '2026-12-29': day } }

    expect(decodeUsageStatisticsGuiSpool(structuredClone(spool))).toEqual(spool)
  })

  it('still reads a file written before visualizations existed', () => {
    const spool = {
      ...EMPTY_USAGE_STATISTICS_GUI_SPOOL,
      days: { '2026-12-29': EMPTY_USAGE_STATISTICS_DAY },
    }

    const decoded = decodeUsageStatisticsGuiSpool(structuredClone(spool))

    expect(decoded.days['2026-12-29']).not.toHaveProperty('visualizations')
  })
})

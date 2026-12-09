import { describe, expect, it } from 'vitest'
import { usageStatisticsHeardFromQuestion } from '../usage-statistics-heard-from'
import { INITIAL_USAGE_STATISTICS_HOST_STATE } from '../usage-statistics-host-state'

const NEW_INSTALL = {
  ...INITIAL_USAGE_STATISTICS_HOST_STATE.install,
  firstSeenDay: '2026-10-01',
  evidenceChecked: true,
}

describe('usageStatisticsHeardFromQuestion', () => {
  it.each([
    ['a new Install with statistics on', true, NEW_INSTALL, undefined, 'ask'],
    ['statistics off', false, NEW_INSTALL, undefined, 'skip'],
    ['an answered question', true, NEW_INSTALL, 'github', 'skip'],
    ['a skipped question', true, NEW_INSTALL, 'declined', 'skip'],
    [
      'an Install that sent install.onboarding',
      true,
      { ...NEW_INSTALL, onboardingReported: true },
      undefined,
      'skip',
    ],
    // An Install upgraded from before statistics looks new until the Host reads its evidence.
    [
      'an Install the Host has not settled',
      true,
      { ...NEW_INSTALL, evidenceChecked: false },
      undefined,
      'pending',
    ],
  ] as const)('asks %s: %s', (_case, enabled, install, answer, expected) => {
    expect(usageStatisticsHeardFromQuestion({ enabled, install, answer })).toBe(expected)
  })
})

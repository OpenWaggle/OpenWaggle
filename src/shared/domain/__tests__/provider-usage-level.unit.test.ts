import { describe, expect, it } from 'vitest'
import { providerUsageLevel } from '../provider-usage-level'

describe('providerUsageLevel', () => {
  it.each([
    [null, 'normal'],
    [0, 'normal'],
    [79.9, 'normal'],
    [80, 'near-limit'],
    [99.9, 'near-limit'],
    [100, 'limit-reached'],
    [130, 'limit-reached'],
  ] as const)('tags %s%% used as %s', (usedPercent, level) => {
    expect(providerUsageLevel(usedPercent)).toBe(level)
  })
})

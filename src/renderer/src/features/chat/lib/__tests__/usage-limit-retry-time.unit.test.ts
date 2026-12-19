import { formatUsageLimitReset } from '@shared/utils/desktop-notification-copy'
import { describe, expect, it } from 'vitest'
import { usageLimitRetryTime } from '../chat-status-row-model'

const NOW = new Date(2026, 11, 18, 14, 0).getTime()

describe('usageLimitRetryTime', () => {
  it.each([
    ['later today', NOW + 33 * 60_000],
    ['now', NOW],
    ['tomorrow', NOW + 12 * 60 * 60_000],
    ['in three days', NOW + 3 * 24 * 60 * 60_000],
  ])('names a retry %s as the usage-limit notice names its reset', (_when, at) => {
    expect(usageLimitRetryTime(at, NOW)).toBe(formatUsageLimitReset(at, NOW))
  })

  it('adds the day only when the retry is not today', () => {
    expect(usageLimitRetryTime(NOW + 33 * 60_000, NOW)).not.toMatch(/^\p{L}/u)
    expect(usageLimitRetryTime(NOW + 3 * 24 * 60 * 60_000, NOW)).toMatch(/^\p{L}+\.? /u)
  })
})

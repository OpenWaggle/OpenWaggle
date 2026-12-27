import { formatUsageLimitReset } from '@shared/utils/desktop-notification-copy'
import { describe, expect, it } from 'vitest'
import { usageLimitRetryTime } from '../chat-status-row-model'

const NOW = new Date(2026, 11, 18, 14, 0).getTime()
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

describe('usageLimitRetryTime', () => {
  it.each([
    ['later today', NOW + 33 * 60_000],
    ['now', NOW],
    ['tomorrow', NOW + 12 * HOUR],
    ['in three days', NOW + 3 * DAY],
    ['in six days', NOW + 6 * DAY],
    ['in a week, earlier in the day', NOW + 7 * DAY - 3 * HOUR],
    ['in sixteen days', NOW + 16 * DAY],
  ])('names a retry %s as the usage-limit notice names its reset', (_when, at) => {
    expect(usageLimitRetryTime(at, NOW)).toBe(formatUsageLimitReset(at, NOW))
  })

  it('adds the day only when the retry is not today', () => {
    expect(usageLimitRetryTime(NOW + 33 * 60_000, NOW)).not.toMatch(/^\p{L}/u)
    expect(usageLimitRetryTime(NOW + 3 * DAY, NOW)).toMatch(/^\p{L}+\.? /u)
  })

  it('adds the date from a week on, where a weekday alone could mean this week', () => {
    const inSixDays = new Date(NOW + 6 * DAY)
    expect(usageLimitRetryTime(inSixDays.getTime(), NOW)).not.toContain(String(inSixDays.getDate()))
    // Seven calendar days on, the same weekday as today: the date tells them apart.
    const nextWeek = new Date(NOW + 7 * DAY - 3 * HOUR)
    expect(usageLimitRetryTime(nextWeek.getTime(), NOW)).toContain(String(nextWeek.getDate()))
    expect(formatUsageLimitReset(nextWeek.getTime(), NOW)).toContain(String(nextWeek.getDate()))
  })
})

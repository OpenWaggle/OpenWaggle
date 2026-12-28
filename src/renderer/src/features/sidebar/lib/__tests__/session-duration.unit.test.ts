import { describe, expect, it } from 'vitest'
import { formatSessionDuration } from '../session-duration'

describe('formatSessionDuration', () => {
  it.each([
    [undefined, ''],
    [0, ''],
    [999, ''],
    [1000, '1s'],
    [42_000, '42s'],
    [60_000, '1m 00s'],
    [194_000, '3m 14s'],
    [3_600_000, '1h 00m'],
    [3_900_000, '1h 05m'],
  ])('formats %s ms as %j', (ms, expected) => {
    expect(formatSessionDuration(ms)).toBe(expected)
  })
})

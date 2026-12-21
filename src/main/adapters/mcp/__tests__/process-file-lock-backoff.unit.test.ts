import { describe, expect, it, vi } from 'vitest'
import { lockRetryDelayMs } from '../process-file-lock'

vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}))

/** The most a random factor in [0, 1) gives. */
const HIGHEST_RANDOM = 0.9999

describe('the wait between tries of a contended process file lock', () => {
  it('is never longer than 300 ms, the cap proper-lockfile kept after its random factor', () => {
    const waits = Array.from({ length: 40 }, (_, attempt) =>
      lockRetryDelayMs(attempt, HIGHEST_RANDOM),
    )

    expect(Math.max(...waits)).toBe(300)
  })

  it('grows from 20 ms, up to twice that by its random factor, as proper-lockfile did', () => {
    expect(lockRetryDelayMs(0, 0)).toBe(20)
    expect(lockRetryDelayMs(0, HIGHEST_RANDOM)).toBe(40)
    expect(lockRetryDelayMs(3, 0)).toBe(55)
    expect(lockRetryDelayMs(3, 0.5)).toBe(82)
  })
})

/** The rules behind Try again now and the automatic resume of a usage-limit pause (#735). */
import { usageLimitNotice } from '@shared/utils/desktop-notification-copy'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type PausedLimit, pausedLimitOf } from '../usage-limit-pause-request'
import {
  AUTOMATIC_RESUME_MIN_INTERVAL_MS,
  automaticResumeAt,
  sleepUntil,
  WALL_CLOCK_CHECK_MS,
} from '../usage-limit-pause-resume'

const AT = Date.UTC(2026, 11, 18, 12, 0)
const MINUTE = 60_000
const HOUR = 60 * MINUTE

afterEach(() => {
  vi.useRealTimers()
})

const PAUSED = {
  limit: 'usage-limit-reached',
  provider: 'anthropic',
  model: 'anthropic/claude-opus-5-5',
  resetsAt: AT + HOUR,
} as const

describe('automaticResumeAt', () => {
  it('resumes a provider usage limit at its reset', () => {
    expect(
      automaticResumeAt({ paused: PAUSED, now: AT, previousAutomaticResumeAt: undefined }),
    ).toBe(AT + HOUR)
  })

  it.each([
    ['credits', { ...PAUSED, limit: 'insufficient-credits' as const }],
    ['no reset time', { limit: PAUSED.limit, provider: PAUSED.provider, model: PAUSED.model }],
    ['a reset already past', { ...PAUSED, resetsAt: AT - 1 }],
    ['a reset this very moment', { ...PAUSED, resetsAt: AT }],
  ] satisfies readonly (readonly [string, PausedLimit])[])(
    'never resumes on %s',
    (_name, paused) => {
      expect(automaticResumeAt({ paused, now: AT, previousAutomaticResumeAt: undefined })).toBe(
        undefined,
      )
    },
  )

  it('keeps a minute after the Run’s previous automatic resume', () => {
    const soon = { ...PAUSED, resetsAt: AT + 3_000 }
    expect(automaticResumeAt({ paused: soon, now: AT, previousAutomaticResumeAt: AT })).toBe(
      AT + AUTOMATIC_RESUME_MIN_INTERVAL_MS,
    )
    expect(automaticResumeAt({ paused: PAUSED, now: AT, previousAutomaticResumeAt: AT })).toBe(
      AT + HOUR,
    )
  })
})

describe('sleepUntil, on the wall clock', () => {
  it('ends soon after wake when the machine slept through the time', async () => {
    vi.useFakeTimers({ now: AT })
    let done: boolean | undefined
    void sleepUntil(AT + 3 * HOUR, new AbortController().signal).then((result) => {
      done = result
    })

    // System sleep: the wall clock jumps, while timers count only the time awake.
    vi.setSystemTime(AT + 5 * HOUR)
    await vi.advanceTimersByTimeAsync(WALL_CLOCK_CHECK_MS)

    expect(done).toBe(true)
  })

  it('ends at once when the Run stops', async () => {
    vi.useFakeTimers({ now: AT })
    const controller = new AbortController()
    const wait = sleepUntil(AT + 3 * HOUR, controller.signal)
    controller.abort()
    await expect(wait).resolves.toBe(false)
  })

  it('waits out the time when the machine stays awake', async () => {
    vi.useFakeTimers({ now: AT })
    let done: boolean | undefined
    void sleepUntil(AT + MINUTE, new AbortController().signal).then((result) => {
      done = result
    })
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    expect(done).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
  })
})

describe('the reset a pause names', () => {
  it('takes the exact reset the provider’s headers named over the rounded one in its words', () => {
    const exact = AT + 65 * HOUR - 7 * MINUTE
    const paused = pausedLimitOf({
      errorMessage: 'Anthropic usage limit reached: resets in ~65 h (Fri 12:59).',
      model: 'anthropic/claude-opus-5-5',
      failedAt: AT,
      resetsAt: exact,
    })
    expect(paused?.resetsAt).toBe(exact)
  })

  it('reads the reset from the words when the provider named it only there', () => {
    const paused = pausedLimitOf({
      errorMessage: 'Anthropic usage limit reached: resets in ~65 h (Fri 12:59).',
      model: 'anthropic/claude-opus-5-5',
      failedAt: AT,
    })
    expect(paused).toMatchObject({ limit: 'usage-limit-reached', resetsAt: AT + 65 * HOUR })
  })
})

describe('the grouped notice of a resume', () => {
  it('says when the Runs resume, with the day when it is not today', () => {
    const notice = usageLimitNotice({
      limit: 'usage-limit-reached',
      providerName: 'Anthropic',
      resetsAt: AT + 2 * 24 * HOUR,
      resumesAt: AT + 2 * 24 * HOUR,
      waitingSessions: 2,
      now: AT,
    })
    expect(notice.waiting).toMatch(/^2 Sessions waiting, resuming at \p{L}/u)
    expect(notice.headline).toMatch(/^Anthropic limit reached, resets \p{L}/u)
  })
})

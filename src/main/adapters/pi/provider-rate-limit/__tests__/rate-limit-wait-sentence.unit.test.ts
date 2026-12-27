import { isRetryableProviderErrorMessage } from '@earendil-works/pi-ai'
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import { describe, expect, it } from 'vitest'
import {
  pausedLimitOf,
  providerLimitResetAt,
} from '../../../../application/usage-limit-pause-request'
import { providerWaitSentence, withProviderWaitSentence } from '../provider-wait-sentence'

const HOUR_MS = 3_600_000
const ANTHROPIC_RATE_LIMIT =
  '429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}'
const OPENAI_RATE_LIMIT =
  'OpenAI API error (429): {"error":{"message":"Rate limit reached for requests","type":"requests","code":"rate_limit_exceeded"}}'
const FAILED_AT = Date.parse('2026-12-23T19:22:37Z')

function overCap(errorMessage: string, waitMs = 65 * HOUR_MS) {
  return withProviderWaitSentence({
    errorMessage,
    providerName: 'Anthropic',
    waitMs,
    resetTime: 'Fri 12:59',
  })
}

describe('the sentence of a wait over the cap (#735)', () => {
  it.each([ANTHROPIC_RATE_LIMIT, OPENAI_RATE_LIMIT, '429 Too Many Requests'])(
    'makes a rate limit a usage limit with a readable reset: %s',
    (errorMessage) => {
      expect(classifyErrorMessage(errorMessage).code).toBe('rate-limited')

      const failed = overCap(errorMessage)

      expect(failed).toBe(
        `${errorMessage}\nAnthropic usage limit reached: resets in ~65 h (Fri 12:59).`,
      )
      const classified = classifyErrorMessage(failed)
      expect(classified.code).toBe('usage-limit-reached')
      expect(providerLimitResetAt(classified.providerMessage ?? failed, FAILED_AT)).toBe(
        FAILED_AT + 65 * HOUR_MS,
      )
    },
  )

  it('reads a wait under two hours in minutes', () => {
    expect(
      providerWaitSentence({
        errorMessage: ANTHROPIC_RATE_LIMIT,
        providerName: 'Anthropic',
        waitMs: 20 * 60_000,
        resetTime: '14:32',
      }),
    ).toBe('Anthropic usage limit reached: resets in ~20 min (14:32).')
  })

  it("lets the pause prefer the headers' exact reset over the rounded one in the words", () => {
    const exact = FAILED_AT + 65 * HOUR_MS - 1234
    const failure = { errorMessage: overCap(ANTHROPIC_RATE_LIMIT), model: 'anthropic/opus' }

    expect(pausedLimitOf({ ...failure, failedAt: FAILED_AT })).toMatchObject({
      limit: 'usage-limit-reached',
      resetsAt: FAILED_AT + 65 * HOUR_MS,
    })
    expect(pausedLimitOf({ ...failure, failedAt: FAILED_AT, resetsAt: exact })).toMatchObject({
      resetsAt: exact,
    })
  })

  it.each([
    ['429 Your credit balance is too low to access the Anthropic API.', 'insufficient-credits'],
    [
      '429 {"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota"}}',
      'insufficient-credits',
    ],
    ['429 You have hit your usage limit for this week.', 'usage-limit-reached'],
    ['Quota exceeded for quota metric generate_content_requests', 'usage-limit-reached'],
    ['503 Service Unavailable', 'provider-down'],
    ['The server had an error while processing your request', 'unknown'],
    ['', 'unknown'],
  ])('keeps the class of any other error: %s', (errorMessage, code) => {
    expect(classifyErrorMessage(errorMessage || 'Unknown error').code).toBe(code)

    for (const waitMs of [16 * 60_000, 65 * HOUR_MS, 429 * HOUR_MS]) {
      const failed = overCap(errorMessage, waitMs)
      expect(failed).toContain('Anthropic asked to wait until Fri 12:59 before the next request.')
      expect(classifyErrorMessage(failed).code).toBe(code)
    }
  })

  it('leaves the reply retryable for Pi, so the extension stops its retry itself', () => {
    expect(isRetryableProviderErrorMessage(overCap(ANTHROPIC_RATE_LIMIT))).toBe(true)
  })
})

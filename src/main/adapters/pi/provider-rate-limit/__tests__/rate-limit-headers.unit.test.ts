import { describe, expect, it } from 'vitest'
import { PROVIDER_RATE_LIMIT_WAIT_CAP_MS, providerRateLimitWaitMs } from '../rate-limit-headers'

const NOW = Date.parse('2026-12-18T12:00:00Z')

describe('providerRateLimitWaitMs (#511)', () => {
  it.each([
    ['retry-after-ms', { 'retry-after-ms': '1500' }, 1500],
    ['Retry-After in seconds', { 'Retry-After': '23' }, 23_000],
    ['Retry-After in fractional seconds', { 'retry-after': '0.25' }, 250],
    ['Retry-After as an HTTP date', { 'retry-after': 'Fri, 18 Dec 2026 12:00:42 GMT' }, 42_000],
    ['an HTTP date already past', { 'retry-after': 'Fri, 18 Dec 2026 11:59:00 GMT' }, 0],
    ['retry-after-ms before Retry-After', { 'retry-after-ms': '800', 'retry-after': '30' }, 800],
    [
      'Retry-After before the reset headers',
      {
        'retry-after': '5',
        'anthropic-ratelimit-tokens-remaining': '0',
        'anthropic-ratelimit-tokens-reset': '2026-12-18T12:01:00Z',
      },
      5000,
    ],
    [
      'the Anthropic reset of a used-up limit',
      {
        'anthropic-ratelimit-requests-remaining': '40',
        'anthropic-ratelimit-requests-reset': '2026-12-18T12:00:01Z',
        'anthropic-ratelimit-input-tokens-remaining': '0',
        'anthropic-ratelimit-input-tokens-reset': '2026-12-18T12:00:17Z',
      },
      17_000,
    ],
    [
      'the latest reset when two Anthropic limits are used up',
      {
        'anthropic-ratelimit-requests-remaining': '0',
        'anthropic-ratelimit-requests-reset': '2026-12-18T12:00:03Z',
        'anthropic-ratelimit-output-tokens-remaining': '0',
        'anthropic-ratelimit-output-tokens-reset': '2026-12-18T12:00:09Z',
      },
      9000,
    ],
    [
      'an OpenAI minutes-and-seconds reset',
      { 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '1m30s' },
      90_000,
    ],
    [
      'an OpenAI milliseconds reset',
      { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '20ms' },
      20,
    ],
    [
      'an OpenAI hours reset, which the caller then caps',
      { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '2h0m0s' },
      7_200_000,
    ],
    [
      'a Retry-After past any reset time as one year, so the reset still names a date',
      { 'retry-after': '100000000000000000000' },
      365 * 24 * 3_600_000,
    ],
  ])('reads %s', (_name, headers, expected) => {
    expect(providerRateLimitWaitMs({ status: 429, headers, now: NOW })).toBe(expected)
  })

  it.each([
    ['a response that is no 429', 503, { 'retry-after': '10' }],
    ['a 429 without a wait', 429, {}],
    [
      'a reset of a limit that has some left',
      429,
      { 'x-ratelimit-remaining-tokens': '12', 'x-ratelimit-reset-tokens': '6m0s' },
    ],
    ['an unreadable Retry-After', 429, { 'retry-after': 'soon' }],
    [
      'an unreadable reset',
      429,
      { 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '' },
    ],
    [
      // #735: the subscription windows are no wait; reading them as one is a separate decision.
      'the Anthropic unified (subscription) headers alone',
      429,
      {
        'anthropic-ratelimit-unified-status': 'rejected',
        'anthropic-ratelimit-unified-reset': '1798203540',
        'anthropic-ratelimit-unified-5h-remaining': '0',
        'anthropic-ratelimit-unified-5h-reset': '1798203540',
      },
    ],
  ])('names no wait for %s', (_name, status, headers) => {
    expect(providerRateLimitWaitMs({ status, headers, now: NOW })).toBeUndefined()
  })
})

describe('PROVIDER_RATE_LIMIT_WAIT_CAP_MS (#735)', () => {
  it('retries and shares a wait of up to 15 minutes', () => {
    expect(PROVIDER_RATE_LIMIT_WAIT_CAP_MS).toBe(15 * 60_000)
  })
})

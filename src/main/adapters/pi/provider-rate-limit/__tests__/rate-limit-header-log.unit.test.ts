import { describe, expect, it } from 'vitest'
import { loggedRateLimitHeaders, rateLimitResponseLogData } from '../rate-limit-header-log'

const SECRET = 'sk-ant-secret-value'

describe("a 429's logged headers (#735)", () => {
  it('logs the rate-limit headers by name, whatever their case, and nothing else', () => {
    const logged = loggedRateLimitHeaders({
      'Retry-After': '3600',
      'retry-after-ms': '3600000',
      'Anthropic-RateLimit-Requests-Remaining': '0',
      'anthropic-ratelimit-requests-reset': '2026-12-25T12:59:00Z',
      'anthropic-ratelimit-unified-reset': '1798203540',
      'x-ratelimit-reset-tokens': '6m0s',
      'X-RateLimit-Remaining-Requests': '0',
      authorization: `Bearer ${SECRET}`,
      'proxy-authorization': `Basic ${SECRET}`,
      cookie: `session=${SECRET}`,
      'set-cookie': `session=${SECRET}; HttpOnly`,
      'x-api-key': SECRET,
      'anthropic-api-key': SECRET,
      'api-key': SECRET,
      'request-id': 'req_01',
      'content-type': 'application/json',
    })

    expect(logged).toEqual({
      'anthropic-ratelimit-requests-remaining': '0',
      'anthropic-ratelimit-requests-reset': '2026-12-25T12:59:00Z',
      'anthropic-ratelimit-unified-reset': '1798203540',
      'retry-after': '3600',
      'retry-after-ms': '3600000',
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-tokens': '6m0s',
    })
    expect(JSON.stringify(logged)).not.toContain(SECRET)
  })

  it('never logs a header that only looks like an allowed one', () => {
    const logged = loggedRateLimitHeaders({
      'retry-after-token': SECRET,
      'x-retry-after': SECRET,
      'x-anthropic-ratelimit-key': SECRET,
      'anthropic-ratelimit': SECRET,
      'ratelimit-policy': SECRET,
    })

    expect(logged).toEqual({})
  })

  it('cuts a long value and bounds how many headers it logs', () => {
    const many = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [`x-ratelimit-limit-${String(index)}`, '1']),
    )
    const logged = loggedRateLimitHeaders({
      ...many,
      'anthropic-ratelimit-requests-reset': 'x'.repeat(5000),
      [`x-ratelimit-${'n'.repeat(500)}`]: '1',
    })

    expect(Object.keys(logged).length).toBeLessThanOrEqual(40)
    expect(logged['anthropic-ratelimit-requests-reset']?.length).toBeLessThanOrEqual(121)
    expect(Object.keys(logged).every((name) => name.length <= 80)).toBe(true)
  })

  it('names the provider and the model beside the headers', () => {
    expect(
      rateLimitResponseLogData({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        headers: { 'retry-after': '30', 'x-api-key': SECRET },
      }),
    ).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      headers: { 'retry-after': '30' },
    })
  })
})

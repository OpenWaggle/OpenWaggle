import { afterEach, describe, expect, it } from 'vitest'
import { createAnthropicResponseUsage } from '../../provider-usage/anthropic-usage'
import { createProviderBackoffs, providerConnectionKey } from '../provider-backoff'
import {
  answer,
  closeTestRuns,
  piRun,
  provider,
  tooManyRequests,
  until,
} from './provider-rate-limit-test-run'

/** How far a timer may fire early, measured by `Date.now()`, before a wait counts as cut short. */
const TIMER_SLACK_MS = 30
const SHORT_WAIT_MS = 600
/** Long enough for the status row, which skips a wait under a second. */
const SHOWN_WAIT_MS = 1500

afterEach(closeTestRuns)

describe('a provider rate limit in a Run (#511)', () => {
  it("waits the provider's Retry-After before Pi's retry, then restores Pi's delay", async () => {
    const backend = await provider([
      tooManyRequests({ 'retry-after': String(SHORT_WAIT_MS / 1000) }),
      answer('done'),
    ])
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
    })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(2)
    const [first = 0, second = 0] = backend.requestTimes
    expect(second - first).toBeGreaterThanOrEqual(SHORT_WAIT_MS - TIMER_SLACK_MS)
    expect(run.retries).toEqual([{ delayMs: expect.any(Number), rateLimitedBy: 'limited AI' }])
    expect(run.retries[0]?.delayMs).toBeGreaterThan(SHORT_WAIT_MS - TIMER_SLACK_MS)
    expect(run.lastReply()?.stopReason).toBe('stop')
    expect(run.settingsManager.getRetrySettings()).toMatchObject({ maxRetries: 2, baseDelayMs: 1 })
  })

  it("records an Anthropic reply's rate-limit headers for the Summary's Usage section", async () => {
    const backend = await provider([
      answer('done', {
        'anthropic-ratelimit-requests-limit': '50',
        'anthropic-ratelimit-requests-remaining': '10',
      }),
    ])
    const responseUsage = createAnthropicResponseUsage()
    const run = await piRun({
      providerId: 'anthropic',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      responseUsage,
    })

    await run.session.prompt('hello')

    expect(responseUsage.latest()?.windows).toEqual([
      expect.objectContaining({ id: 'requests', usedPercent: 80, detail: '10 of 50 left' }),
    ])
  })

  it('never retries a usage limit or credits, whatever wait the provider names', async () => {
    const backend = await provider([
      tooManyRequests(
        { 'retry-after': '1' },
        'Monthly usage limit reached. Your quota exceeded its allowance.',
        'insufficient_quota',
      ),
      answer('never'),
    ])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    expect(run.retries).toEqual([])
    expect(run.lastReply()?.errorMessage).not.toContain('Rate limited by')
    expect(backoffs.remaining(providerConnectionKey(run.model))).toBeUndefined()
  })

  it('holds another Run on the same provider until the wait is over, not one on another', async () => {
    const backoffs = createProviderBackoffs()
    const limited = await provider([
      tooManyRequests({ 'retry-after-ms': String(SHOWN_WAIT_MS) }),
      answer('first, retried'),
      answer('second'),
    ])
    const other = await provider([answer('other')])
    const first = await piRun({ providerId: 'limited', baseUrl: limited.baseUrl, backoffs })
    const second = await piRun({ providerId: 'limited', baseUrl: limited.baseUrl, backoffs })
    const elsewhere = await piRun({ providerId: 'other', baseUrl: other.baseUrl, backoffs })

    const firstRun = first.session.prompt('first')
    await until(() => backoffs.remaining(providerConnectionKey(first.model)) !== undefined)
    const deadline =
      Date.now() + (backoffs.remaining(providerConnectionKey(first.model))?.remainingMs ?? 0)
    await Promise.all([
      firstRun,
      second.session.prompt('second'),
      elsewhere.session.prompt('other'),
    ])

    expect(limited.requestTimes).toHaveLength(3)
    for (const time of limited.requestTimes.slice(1)) {
      expect(time).toBeGreaterThanOrEqual(deadline - TIMER_SLACK_MS)
    }
    expect(other.requestTimes[0]).toBeLessThan(deadline - TIMER_SLACK_MS)
    expect(second.transport.map((event) => event.type)).toEqual([
      'auto_retry_start',
      'auto_retry_end',
    ])
    expect(second.transport[0]).toMatchObject({ attempt: 0, rateLimitedBy: 'limited AI' })
    expect(second.transport[1]).toMatchObject({ success: true, attempt: 0 })
    expect(elsewhere.transport).toEqual([])
    expect(second.lastReply()?.stopReason).toBe('stop')
  })

  it('stops waiting when the Run is stopped', async () => {
    const backoffs = createProviderBackoffs()
    const backend = await provider([answer('never waited for')])
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })
    backoffs.note(providerConnectionKey(run.model), 60_000, 'limited AI')

    const started = Date.now()
    const prompt = run.session.prompt('hello')
    await until(() => run.transport.length > 0)
    await run.session.abort()
    await prompt

    expect(Date.now() - started).toBeLessThan(SHORT_WAIT_MS * 10)
    expect(run.transport.at(-1)).toMatchObject({ type: 'auto_retry_end', cancelled: true })
    expect(run.lastReply()?.stopReason).toBe('aborted')
  })
})

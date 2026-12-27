import { classifyErrorMessage } from '@shared/domain/error-classifier'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProviderBackoffs, providerConnectionKey } from '../provider-backoff'
import {
  answer,
  closeTestRuns,
  pauseDeciding,
  piRun,
  provider,
  tooManyRequests,
  until,
} from './provider-rate-limit-test-run'

afterEach(closeTestRuns)

describe('a provider wait over the cap is a usage limit (#735)', () => {
  it("waits out a wait up to the cap in Pi's retry and shares it with the connection", async () => {
    const fiveMinutes = 5 * 60_000
    const backend = await provider([tooManyRequests({ 'retry-after': '300' }), answer('never')])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    const prompt = run.session.prompt('hello')
    await until(() => run.retries.length > 0)
    const shared = backoffs.remaining(providerConnectionKey(run.model))?.remainingMs ?? 0
    await run.session.abort()
    await prompt

    // Pi's retry sleeps the provider's five minutes, and the connection's other Runs wait too.
    // The wait counts from the 429's arrival, so a millisecond or two may have passed.
    expect(run.retries).toEqual([{ delayMs: expect.any(Number), rateLimitedBy: 'limited AI' }])
    expect(run.retries[0]?.delayMs).toBeGreaterThan(fiveMinutes - 1000)
    expect(run.retries[0]?.delayMs).toBeLessThanOrEqual(fiveMinutes)
    expect(shared).toBeGreaterThan(fiveMinutes - 1000)
    expect(backend.requestTimes).toHaveLength(1)
  })

  it('makes a wait over the cap a usage limit, without retrying or sharing it', async () => {
    const backend = await provider([tooManyRequests({ 'retry-after': '3600' }), answer('never')])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    expect(run.retries).toEqual([])
    const error = run.lastReply()?.errorMessage ?? ''
    expect(error).toContain('limited AI usage limit reached: resets in ~60 min (14:32).')
    expect(error).not.toContain('Rate limited by')
    // A Run without the pause, a Waggle Run, fails with the usage-limit card.
    expect(classifyErrorMessage(error).code).toBe('usage-limit-reached')
    expect(run.settingsManager.getRetrySettings().maxRetries).toBe(0)
    // Other Runs are not held for an hour: they get the provider's own answer.
    expect(backoffs.remaining(providerConnectionKey(run.model))).toBeUndefined()
  })

  it.each([true, false])(
    "pauses a classic Run on a wait over the cap at the headers' exact reset (Pi retry on: %s)",
    async (retryEnabled) => {
      const now = Date.parse('2026-12-23T19:22:37.000Z')
      const reset = '2026-12-26T12:59:17.345Z'
      const backend = await provider([
        tooManyRequests({
          'anthropic-ratelimit-requests-remaining': '0',
          'anthropic-ratelimit-requests-reset': reset,
        }),
        answer('never'),
      ])
      const pause = pauseDeciding({ kind: 'stop' })
      const run = await piRun({
        providerId: 'limited',
        baseUrl: backend.baseUrl,
        backoffs: createProviderBackoffs(),
        retryEnabled,
        pause,
        now: () => now,
      })

      await run.session.prompt('hello')

      expect(backend.requestTimes).toHaveLength(1)
      expect(run.retries).toEqual([])
      expect(pause.decide).toHaveBeenCalledTimes(1)
      expect(pause.decide).toHaveBeenCalledWith(
        expect.objectContaining({
          errorMessage: expect.stringContaining(
            'limited AI usage limit reached: resets in ~66 h (14:32).',
          ),
          model: 'limited/echo',
          // The reset the header named, to the millisecond, not the "~66 h" of the words.
          resetsAt: Date.parse(reset),
        }),
      )
      expect(pause.endRun).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps the class of a credits error over the cap and gives the pause its reset', async () => {
    const now = Date.parse('2026-12-23T19:22:37.000Z')
    const backend = await provider([
      tooManyRequests(
        { 'retry-after': '7200' },
        'Your credit balance is too low to access the API.',
        'invalid_request_error',
      ),
      answer('never'),
    ])
    const pause = pauseDeciding({ kind: 'stop' })
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      pause,
      now: () => now,
    })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    const error = run.lastReply()?.errorMessage ?? ''
    expect(error).toContain('limited AI asked to wait until 14:32 before the next request.')
    expect(classifyErrorMessage(error).code).toBe('insufficient-credits')
    expect(pause.decide).toHaveBeenCalledWith(
      expect.objectContaining({ resetsAt: now + 7_200_000 }),
    )
  })

  it("gives the pause the headers' reset for a quota error Pi would never retry", async () => {
    const now = Date.parse('2026-12-23T19:22:37.000Z')
    const backend = await provider([
      tooManyRequests(
        { 'retry-after': '7200' },
        'You exceeded your current quota.',
        'insufficient_quota',
      ),
      answer('never'),
    ])
    const pause = pauseDeciding({ kind: 'stop' })
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      pause,
      now: () => now,
    })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    // The provider's own words: they already say why it stopped.
    expect(run.lastReply()?.errorMessage).not.toContain('asked to wait until')
    expect(pause.decide).toHaveBeenCalledWith(
      expect.objectContaining({ resetsAt: now + 7_200_000 }),
    )
  })

  it.each([
    ['no header', {}],
    [
      'only the Anthropic subscription headers',
      {
        'anthropic-ratelimit-unified-status': 'rejected',
        'anthropic-ratelimit-unified-reset': '1798203540',
      },
    ],
  ])("leaves a 429 that names no wait (%s) to Pi's own retry", async (_name, headers) => {
    const backend = await provider([tooManyRequests(headers), answer('done')])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(2)
    expect(run.retries).toEqual([{ delayMs: 1, rateLimitedBy: 'limited AI' }])
    expect(run.lastReply()?.stopReason).toBe('stop')
    expect(backoffs.remaining(providerConnectionKey(run.model))).toBeUndefined()
  })

  it("logs each 429's rate-limit headers and never its credentials", async () => {
    const backend = await provider([
      tooManyRequests({
        'retry-after': '1',
        'x-ratelimit-remaining-requests': '0',
        'set-cookie': 'session=secret-cookie',
        'x-api-key': 'secret-key',
      }),
      answer('done', { 'x-ratelimit-remaining-requests': '9' }),
    ])
    const logger = { warn: vi.fn() }
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      logger,
    })

    await run.session.prompt('hello')

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), {
      provider: 'limited',
      model: 'echo',
      headers: { 'retry-after': '1', 'x-ratelimit-remaining-requests': '0' },
    })
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/secret/u)
  })
})

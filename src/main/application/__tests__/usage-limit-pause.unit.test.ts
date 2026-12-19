import { hiveNextActor, hivePendingRequestOf } from '@shared/domain/hive-next-actor'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CREDITS,
  FAILED_AT,
  MINUTE_MS,
  NO_RESET,
  RATE_LIMIT,
  RUN_ID,
  SESSION_ID,
  USAGE_LIMIT,
  answer,
  failure,
  pauseWith,
  waitForCard,
  resetUsageLimitPauseFixtures,
} from './usage-limit-pause.fixtures'

afterEach(resetUsageLimitPauseFixtures)

describe('the usage-limit pause (ADR 0092)', () => {
  it.each([
    ['a usage limit', USAGE_LIMIT, true],
    ['exhausted credits', CREDITS, true],
    ['a rate limit, which Pi retries', RATE_LIMIT, false],
  ])('pauses on %s: %s', async (_name, message, pauses) => {
    const { pause } = await pauseWith()
    expect(pause.pauses(message)).toBe(pauses)
  })

  it('asks only the person, preselects nothing, and offers allowed models off the limited provider', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(card).toMatchObject({
      title: 'ChatGPT limit reached',
      purpose: 'user-input',
      respondents: 'person',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        model: 'openai-codex/gpt-6',
        // In the person's order: no restricted, unavailable or limited provider's model.
        choices: ['google/gemini', 'anthropic/opus'],
        resetsAt: FAILED_AT + 33 * MINUTE_MS,
      },
    })
    // An accepted answer without a pick continues on nothing.
    expect(answer(card, { kind: 'confirm', accepted: true })).toMatchObject({
      ok: false,
      error: { code: 'invalid-response-payload' },
    })
    expect(
      answer(card, {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'blocked/m' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-response-payload' } })

    answer(card, { kind: 'confirm', accepted: false })
    await expect(decision).resolves.toEqual({ kind: 'stop' })
  })

  it('refuses an agent’s answer and shows a Worker’s parent that the person acts next', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(
      answer(
        card,
        { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } },
        'automation',
      ),
    ).toEqual({
      ok: false,
      error: {
        code: 'interaction-requires-person',
        message: 'Only a person can answer a usage-limit pause; it is waiting in the app.',
      },
    })
    expect(
      hiveNextActor({ delegationState: 'working', pendingRequest: hivePendingRequestOf(card) }),
    ).toEqual({ nextActor: 'user', reason: 'awaiting-answer' })

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('Continue makes the picked model the Session’s from inside the paused Run', async () => {
    const { pause, events, setModel } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(
      answer(card, {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'anthropic/opus' },
      }),
    ).toMatchObject({ ok: true })

    await expect(decision).resolves.toEqual({ kind: 'continue', model: 'anthropic/opus' })
    expect(setModel).toHaveBeenCalledWith(SESSION_ID, 'anthropic/opus', { forRun: RUN_ID })
  })

  it('Wait for reset waits until the provider’s reset time, then retries', async () => {
    const { pause, events, sleeps } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    answer(card, { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } })

    await expect(decision).resolves.toEqual({ kind: 'retry' })
    expect(sleeps).toEqual([33 * MINUTE_MS])
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'auto_retry_start',
        delayMs: 33 * MINUTE_MS,
        retriesAt: FAILED_AT + 33 * MINUTE_MS,
      }),
    )
  })

  it('offers no Wait for reset when the provider named no reset time', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(NO_RESET))
    const card = await waitForCard(events)

    expect(card.usageLimit?.resetsAt).toBeUndefined()
    expect(
      answer(card, { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-response-payload' } })

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('Stop ends the Run on the limit’s error, as the usage-limit card shows it', async () => {
    const { pause, events } = await pauseWith()
    pause.endRun(USAGE_LIMIT)

    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'agent_end',
        reason: 'error',
        error: expect.objectContaining({ code: 'usage-limit-reached' }),
      }),
    )
  })

  it('ends without a decision when the Run is stopped while it waits', async () => {
    const { pause, events, controller } = await pauseWith()
    const decision = pause.decide(failure(CREDITS))
    await waitForCard(events)

    controller.abort()

    await expect(decision).resolves.toEqual({ kind: 'cancelled' })
  })
})

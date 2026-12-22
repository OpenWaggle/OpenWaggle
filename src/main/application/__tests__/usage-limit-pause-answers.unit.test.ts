import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SETTINGS,
  USAGE_LIMIT,
  answer,
  failure,
  pauseWith,
  pausedCards,
  waitForCard,
  useSettings,
  resetUsageLimitPauseFixtures,
} from './usage-limit-pause.fixtures'

afterEach(resetUsageLimitPauseFixtures)

describe('answers to a usage-limit pause (ADR 0092)', () => {
  it.each([
    [
      'Continue on a model the pause did not offer',
      { accepted: true, usageLimit: { choice: 'continue', model: 'blocked/m' } },
    ],
    [
      'Continue on a model that is not available',
      { accepted: true, usageLimit: { choice: 'continue', model: 'google/offline' } },
    ],
    [
      'Continue with a thinking level the picked model does not support',
      {
        accepted: true,
        usageLimit: { choice: 'continue', model: 'google/gemini', thinkingLevel: 'max' },
      },
    ],
    ['an accepted answer with no choice', { accepted: true }],
    ['Stop carrying a choice', { accepted: false, usageLimit: { choice: 'wait-for-reset' } }],
  ] as const)('refuses %s and keeps waiting for the person', async (_name, reply) => {
    const { pause, events, setModel, setThinkingLevel } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(answer(card, { kind: 'confirm', ...reply })).toMatchObject({
      ok: false,
      error: { code: 'invalid-response-payload' },
    })
    expect(answer(card, { kind: 'confirm', accepted: false })).toMatchObject({ ok: true })
    await expect(decision).resolves.toEqual({ kind: 'stop' })
    expect(setModel).not.toHaveBeenCalled()
    expect(setThinkingLevel).not.toHaveBeenCalled()
  })

  it('asks again, saying why, when the project stopped allowing the pick while the card was open', async () => {
    const { pause, events, setModel, setThinkingLevel } = await pauseWith({
      thinkingLevel: 'low',
    })
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)
    useSettings({ ...SETTINGS, providerRestrictions: { blocked: false, anthropic: false } })

    answer(card, {
      kind: 'confirm',
      accepted: true,
      usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'high' },
    })

    await vi.waitFor(() => {
      expect(pausedCards(events)).toHaveLength(2)
    })
    const again = pausedCards(events)[1]
    expect(setModel).not.toHaveBeenCalled()
    expect(setThinkingLevel).not.toHaveBeenCalled()
    expect(again?.usageLimit?.choices).toEqual(['google/gemini'])
    expect(again?.usageLimit?.thinkingLevel).toBe('low')
    expect(again?.usageLimit?.providerMessage).toMatch(/^This Session's model "anthropic\/opus"/)
    expect(again?.usageLimit?.providerMessage).toContain(card.usageLimit?.providerMessage)

    if (again) answer(again, { kind: 'confirm', accepted: false })
    await expect(decision).resolves.toEqual({ kind: 'stop' })
  })
})

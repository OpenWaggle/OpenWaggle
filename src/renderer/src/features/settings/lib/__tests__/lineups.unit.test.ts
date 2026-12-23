import { describe, expect, it } from 'vitest'
import {
  GPT,
  OPUS,
  PROVIDER_MODELS,
  SONNET,
  createLineup,
} from '../../components/__tests__/WaggleSection.test-utils'
import {
  lineupCanBeSaved,
  lineupIsTooSmall,
  lineupModelEntry,
  lineupModelName,
  lineupModelsLine,
  lineupProviders,
  maxAttemptsFor,
  thinkingLevelFor,
  totalAttempts,
  withModelAt,
  withoutModelAt,
} from '../lineups'

const { models } = createLineup()

describe('Lineups on the Waggle Mode page', () => {
  it('counts attempts and says a lineup with fewer than two cannot run', () => {
    expect(totalAttempts(models)).toBe(3)
    expect(lineupIsTooSmall(models)).toBe(false)
    expect(lineupIsTooSmall([{ model: SONNET, thinkingLevel: 'low', attempts: 1 }])).toBe(true)
  })

  it('caps one model at four attempts and at the room the group has left', () => {
    expect(maxAttemptsFor(models, 1)).toBe(4)
    const crowded = [
      { model: SONNET, thinkingLevel: 'low', attempts: 4 },
      { model: OPUS, thinkingLevel: 'low', attempts: 4 },
      { model: GPT, thinkingLevel: 'low', attempts: 4 },
      { model: SONNET, thinkingLevel: 'low', attempts: 3 },
      { model: OPUS, thinkingLevel: 'low', attempts: 1 },
    ] as const
    // 16 attempts in all: the last model may only keep what it has.
    expect(maxAttemptsFor(crowded, 4)).toBe(1)
    expect(maxAttemptsFor(crowded, 3)).toBe(3)
  })

  it('refuses to store a blank name, no models, or more than 16 attempts', () => {
    expect(lineupCanBeSaved(createLineup())).toBe(true)
    expect(lineupCanBeSaved(createLineup({ name: ' ' }))).toBe(false)
    expect(lineupCanBeSaved(createLineup({ models: [] }))).toBe(false)
    expect(
      lineupCanBeSaved(
        createLineup({
          models: [
            { model: SONNET, thinkingLevel: 'low', attempts: 4 },
            { model: OPUS, thinkingLevel: 'low', attempts: 4 },
            { model: GPT, thinkingLevel: 'low', attempts: 4 },
            { model: SONNET, thinkingLevel: 'low', attempts: 4 },
            { model: OPUS, thinkingLevel: 'low', attempts: 1 },
          ],
        }),
      ),
    ).toBe(false)
  })

  it('names models from the catalog and writes the card line', () => {
    expect(lineupModelName(PROVIDER_MODELS, GPT)).toBe('GPT-5')
    expect(lineupModelsLine(PROVIDER_MODELS, models)).toBe('Claude Sonnet 4.5, GPT-5 ×2')
    expect(lineupProviders(models)).toEqual(['anthropic', 'openai'])
  })

  it('picks Medium when a model has it, else the highest level it has', () => {
    expect(thinkingLevelFor(['low', 'medium', 'high'])).toBe('medium')
    expect(thinkingLevelFor(['off'])).toBe('off')
    expect(thinkingLevelFor(undefined)).toBe('medium')
    expect(lineupModelEntry(GPT, ['low', 'high'])).toEqual({
      model: GPT,
      thinkingLevel: 'high',
      attempts: 1,
    })
  })

  it('edits and removes a model without touching the others', () => {
    expect(withModelAt(models, 0, { attempts: 3 })[0]).toMatchObject({ model: SONNET, attempts: 3 })
    expect(withModelAt(models, 0, { attempts: 3 })[1]).toBe(models[1])
    expect(withoutModelAt(models, 0).map((entry) => entry.model)).toEqual([GPT])
  })
})

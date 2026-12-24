import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import { SupportedModelId } from '@shared/types/brand'
import type { LineupModel } from '@shared/types/parallel-waggle'
import { describe, expect, it } from 'vitest'
import {
  askPreselection,
  hasRoomToAsk,
  maxAskedAttempts,
  withAttemptsAt,
  withoutModelAt,
  type AskLimits,
} from '../ask-other-models'

const LIMITS: AskLimits = {
  minPerModel: MIN_ATTEMPTS_PER_MODEL,
  maxPerModel: MAX_ATTEMPTS_PER_MODEL,
  maxAsked: MAX_ATTEMPTS_PER_GROUP - 1,
}
const MAX_ASKED_ATTEMPTS = LIMITS.maxAsked

const SONNET = SupportedModelId('anthropic/claude-sonnet-4-5')
const OPUS = SupportedModelId('anthropic/claude-opus-4')
const GPT = SupportedModelId('openai/gpt-5')
const GEMINI = SupportedModelId('google/gemini-3')
const MINI = SupportedModelId('openai/gpt-5-mini')

function entry(model: SupportedModelId, attempts = 1) {
  const lineupModel: LineupModel = { model, thinkingLevel: 'medium', attempts }
  return lineupModel
}

describe('askPreselection', () => {
  it('starts empty with no default lineup', () => {
    expect(askPreselection(null, SONNET, LIMITS)).toEqual([])
  })

  it('takes the default lineup’s models without the Session’s own', () => {
    const lineup = { models: [entry(SONNET, 2), entry(OPUS), entry(GPT, 2)] }
    expect(askPreselection(lineup, SONNET, LIMITS)).toEqual([entry(OPUS), entry(GPT, 2)])
  })

  it('asks a model once when a hand-edited lineup lists it twice, keeping its first entry', () => {
    const lineup = { models: [entry(OPUS, 2), entry(GPT), entry(OPUS, 1)] }
    expect(askPreselection(lineup, SONNET, LIMITS)).toEqual([entry(OPUS, 2), entry(GPT)])
  })

  it('keeps every model of the lineup when the Session’s model is not in it', () => {
    const lineup = { models: [entry(OPUS), entry(GPT)] }
    expect(askPreselection(lineup, SONNET, LIMITS)).toEqual(lineup.models)
    expect(askPreselection(lineup, null, LIMITS)).toEqual(lineup.models)
  })

  it('cuts the Attempts to the room the Session leaves in the group', () => {
    const lineup = {
      models: [entry(OPUS, 4), entry(GPT, 4), entry(GEMINI, 4), entry(MINI, 4)],
    }
    expect(askPreselection(lineup, SONNET, LIMITS)).toEqual([
      entry(OPUS, 4),
      entry(GPT, 4),
      entry(GEMINI, 4),
      entry(MINI, MAX_ASKED_ATTEMPTS - 12),
    ])
  })
})

describe('the picker’s list', () => {
  const crowded = [entry(OPUS, 4), entry(GPT, 4), entry(GEMINI, 4), entry(MINI, 2)]

  it('lets one model take four Attempts, and no more than the group has room for', () => {
    expect(maxAskedAttempts([entry(OPUS)], 0, LIMITS)).toBe(4)
    expect(maxAskedAttempts(crowded, 0, LIMITS)).toBe(4)
    expect(maxAskedAttempts(crowded, 3, LIMITS)).toBe(MAX_ASKED_ATTEMPTS - 12)
  })

  it('knows when the group is full', () => {
    expect(hasRoomToAsk(crowded, LIMITS)).toBe(true)
    expect(hasRoomToAsk(withAttemptsAt(crowded, 3, 3), LIMITS)).toBe(false)
  })

  it('changes the Attempts of one model, and removes one', () => {
    const models = [entry(OPUS), entry(GPT)]
    expect(withAttemptsAt(models, 1, 3)).toEqual([entry(OPUS), entry(GPT, 3)])
    expect(withoutModelAt(models, 0)).toEqual([entry(GPT)])
  })
})

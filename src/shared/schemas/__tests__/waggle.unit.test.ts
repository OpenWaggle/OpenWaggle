import { safeDecodeUnknown } from '@shared/schema'
import { waggleConfigSchema, wagglePresetSchema } from '@shared/schemas/waggle'
import { describe, expect, it } from 'vitest'

const config = {
  mode: 'sequential',
  agents: [
    {
      label: 'Architect',
      model: 'openai/gpt-5.5',
      roleDescription: 'Plans the implementation.',
      color: 'blue',
    },
    {
      label: 'Reviewer',
      model: 'anthropic/claude-sonnet-4-5',
      roleDescription: 'Reviews the implementation.',
      color: 'amber',
    },
  ],
  stop: { stopEarlyOnAgreement: true, maxTurns: 4 },
} as const

describe('waggleConfigSchema', () => {
  it('accepts inherited model bindings at shared app boundaries', () => {
    const result = safeDecodeUnknown(waggleConfigSchema, {
      ...config,
      agents: [
        { ...config.agents[0], model: '$inherit' },
        { ...config.agents[1], model: '$inherit' },
      ],
    })

    expect(result.success).toBe(true)
  })

  it('rejects invalid model bindings at shared app boundaries', () => {
    const result = safeDecodeUnknown(waggleConfigSchema, {
      ...config,
      agents: [{ ...config.agents[0], model: 'not-a-provider-model' }, config.agents[1]],
    })

    expect(result.success).toBe(false)
  })

  it('rejects configs with more than two agents at shared app boundaries', () => {
    const result = safeDecodeUnknown(waggleConfigSchema, {
      ...config,
      agents: [...config.agents, { ...config.agents[0], label: 'Mediator' }],
    })

    expect(result.success).toBe(false)
  })

  describe('stop config', () => {
    function decodedStop(stop: unknown) {
      const result = safeDecodeUnknown(waggleConfigSchema, { ...config, stop })
      return result.success ? result.data.stop : null
    }

    it('reads the current shape as it is', () => {
      expect(decodedStop({ stopEarlyOnAgreement: false, maxTurns: 12 })).toEqual({
        stopEarlyOnAgreement: false,
        maxTurns: 12,
      })
    })

    it('migrates the legacy shape on read: consensus to true, user-stop to false', () => {
      expect(decodedStop({ primary: 'consensus', maxTurnsSafety: 8 })).toEqual({
        stopEarlyOnAgreement: true,
        maxTurns: 8,
      })
      expect(decodedStop({ primary: 'user-stop', maxTurnsSafety: 8 })).toEqual({
        stopEarlyOnAgreement: false,
        maxTurns: 8,
      })
    })

    it('clamps a legacy turn limit into 2 to 20', () => {
      expect(decodedStop({ primary: 'consensus', maxTurnsSafety: 1 })?.maxTurns).toBe(2)
      expect(decodedStop({ primary: 'consensus', maxTurnsSafety: 100 })?.maxTurns).toBe(20)
    })

    it('migrates a legacy preset', () => {
      const result = safeDecodeUnknown(wagglePresetSchema, {
        id: 'legacy',
        name: 'Legacy',
        description: '',
        config: { ...config, stop: { primary: 'user-stop', maxTurnsSafety: 5 } },
        isBuiltIn: false,
        createdAt: 0,
        updatedAt: 0,
      })

      expect(result.success ? result.data.config.stop : null).toEqual({
        stopEarlyOnAgreement: false,
        maxTurns: 5,
      })
    })

    it.each([
      ['a turn limit below 2', { stopEarlyOnAgreement: true, maxTurns: 1 }],
      ['a turn limit above 20', { stopEarlyOnAgreement: true, maxTurns: 21 }],
      ['a non-boolean flag', { stopEarlyOnAgreement: 'yes', maxTurns: 4 }],
      ['an unknown legacy condition', { primary: 'timeout', maxTurnsSafety: 8 }],
      ['a legacy turn limit of 0', { primary: 'consensus', maxTurnsSafety: 0 }],
    ])('rejects %s', (_name, stop) => {
      expect(decodedStop(stop)).toBeNull()
    })
  })
})

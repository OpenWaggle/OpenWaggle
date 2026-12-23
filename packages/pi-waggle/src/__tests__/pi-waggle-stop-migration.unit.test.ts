import { describe, expect, it } from 'vitest'
import { parsePiWaggleModeState } from '../protocol.js'

const agents = [
  { label: 'A', model: '$inherit', roleDescription: 'A', color: 'blue' },
  { label: 'B', model: '$inherit', roleDescription: 'B', color: 'amber' },
]

describe('Pi mode state written before stopEarlyOnAgreement', () => {
  it.each([
    ['consensus', true],
    ['user-stop', false],
  ])('reads a stored %s stop as stopEarlyOnAgreement: %s', (primary, expected) => {
    const state = parsePiWaggleModeState({
      enabled: true,
      updatedAt: 1,
      config: { mode: 'sequential', agents, stop: { primary, maxTurnsSafety: 30 } },
    })

    expect(state?.config?.stop).toEqual({ stopEarlyOnAgreement: expected, maxTurns: 20 })
  })

  it('still reads the current shape', () => {
    const state = parsePiWaggleModeState({
      enabled: true,
      updatedAt: 1,
      config: { mode: 'sequential', agents, stop: { stopEarlyOnAgreement: false, maxTurns: 3 } },
    })

    expect(state?.config?.stop).toEqual({ stopEarlyOnAgreement: false, maxTurns: 3 })
  })
})

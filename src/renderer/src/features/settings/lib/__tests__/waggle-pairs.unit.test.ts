import { describe, expect, it } from 'vitest'
import { createPreset } from '../../components/__tests__/WaggleSection.test-utils'
import {
  duplicatePair,
  newPair,
  pairCanBeSaved,
  pairRuleText,
  turnCells,
  turnSummarySentence,
  withAgent,
  withStop,
} from '../waggle-pairs'

const { config } = createPreset()

describe('Pairs on the Waggle Mode page', () => {
  it("states a pair's turn rule on its card", () => {
    expect(pairRuleText(config)).toBe('Up to 8 turns, stops on agreement')
    expect(pairRuleText(withStop(config, { stopEarlyOnAgreement: false, maxTurns: 6 }))).toBe(
      '6 turns',
    )
  })

  it('sums the turns up in a sentence', () => {
    expect(turnSummarySentence(withStop(config, { maxTurns: 4 }))).toBe(
      'Reviewer and Implementer take turns for up to 4 replies, and stop as soon as both agree.',
    )
    expect(turnSummarySentence(withStop(config, { stopEarlyOnAgreement: false }))).toBe(
      'Reviewer and Implementer take turns for 8 replies.',
    )
  })

  it('alternates agents over the turns and dims those early agreement may skip', () => {
    const cells = turnCells(withStop(config, { maxTurns: 4 }))

    expect(cells.map((cell) => cell.agent.label)).toEqual([
      'Reviewer',
      'Implementer',
      'Reviewer',
      'Implementer',
    ])
    expect(cells.map((cell) => cell.mayBeSkipped)).toEqual([false, false, true, true])
    expect(
      turnCells(withStop(config, { maxTurns: 4, stopEarlyOnAgreement: false })).some(
        (cell) => cell.mayBeSkipped,
      ),
    ).toBe(false)
  })

  it('changes one agent and leaves the other alone', () => {
    const next = withAgent(config, 1, { label: 'Fixer' })

    expect(next.agents[0]).toBe(config.agents[0])
    expect(next.agents[1]).toMatchObject({ label: 'Fixer', color: 'amber' })
  })

  it('refuses to store a blank name or agent name', () => {
    const pair = createPreset()
    expect(pairCanBeSaved(pair)).toBe(true)
    expect(pairCanBeSaved({ ...pair, name: '  ' })).toBe(false)
    expect(pairCanBeSaved({ ...pair, config: withAgent(pair.config, 0, { label: '' }) })).toBe(
      false,
    )
  })

  it('starts a new pair on the Session model and a copy as a custom pair with no id', () => {
    const created = newPair()
    expect(created).toMatchObject({ id: '', name: 'New pair', isBuiltIn: false })
    expect(created.config.agents.map((agent) => agent.model)).toEqual(['$inherit', '$inherit'])
    expect(created.config.stop).toEqual({ stopEarlyOnAgreement: true, maxTurns: 8 })

    const copy = duplicatePair(createPreset({ isBuiltIn: true }))
    expect(copy).toMatchObject({ id: '', name: 'Review Pair copy', isBuiltIn: false })
    expect(copy.config).toEqual(config)
  })
})

import { describe, expect, it } from 'vitest'
import { cachedTurnTotals, forgetTurnTotals, rememberTurnTotals } from '../turn-checkpoint-totals'

const TOTALS = { insertions: 1, deletions: 2 }
const SESSIONS_KEPT = 200

describe("the Turn picker's totals kept in memory", () => {
  it('answers only for the patch the Turn holds, identified by its creation time', () => {
    rememberTurnTotals('session-a', 'turn-1', 10, TOTALS)

    expect(cachedTurnTotals('session-a', 'turn-1', 10)).toMatchObject(TOTALS)
    expect(cachedTurnTotals('session-a', 'turn-1', 11)).toBeUndefined()
    expect(cachedTurnTotals('session-a', 'turn-2', 10)).toBeUndefined()
  })

  it('forgets removed Turns and a removed Session', () => {
    rememberTurnTotals('session-b', 'turn-1', 10, TOTALS)
    rememberTurnTotals('session-b', 'turn-2', 10, TOTALS)

    forgetTurnTotals('session-b', ['turn-1'])
    expect(cachedTurnTotals('session-b', 'turn-1', 10)).toBeUndefined()
    expect(cachedTurnTotals('session-b', 'turn-2', 10)).toBeDefined()

    forgetTurnTotals('session-b')
    expect(cachedTurnTotals('session-b', 'turn-2', 10)).toBeUndefined()
  })

  it('keeps the most recently listed Sessions, dropping the least recent', () => {
    rememberTurnTotals('first', 'turn', 1, TOTALS)
    rememberTurnTotals('second', 'turn', 1, TOTALS)
    for (let index = 0; index < SESSIONS_KEPT; index += 1) {
      // Listing the second again keeps it among the most recent.
      rememberTurnTotals('second', 'turn', 1, TOTALS)
      rememberTurnTotals(`other-${String(index)}`, 'turn', 1, TOTALS)
    }

    expect(cachedTurnTotals('first', 'turn', 1)).toBeUndefined()
    expect(cachedTurnTotals('second', 'turn', 1)).toBeDefined()
  })
})

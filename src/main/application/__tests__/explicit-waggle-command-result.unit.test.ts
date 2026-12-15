import { describe, expect, it } from 'vitest'
import {
  type ExplicitWaggleCommandResult,
  explicitWaggleFailureCode,
  explicitWaggleTerminalResult,
} from '../explicit-waggle-command-result'

describe('explicitWaggleTerminalResult', () => {
  it('fails a nominally successful run that ended with an error before an assistant response', () => {
    expect(
      explicitWaggleTerminalResult({
        outcome: 'success',
        newMessages: [],
        lastError: 'provider stream failed',
      }),
    ).toEqual({ terminalStatus: 'failed' })
  })
})

describe('explicitWaggleFailureCode', () => {
  it.each<[string, ExplicitWaggleCommandResult, string | undefined]>([
    [
      'an error',
      { outcome: 'error', message: 'Rate limited', code: 'rate-limited' },
      'rate-limited',
    ],
    [
      'an error before any answer, classified as its terminal event is',
      { outcome: 'success', newMessages: [], lastError: 'terminated: read ECONNRESET' },
      'connection-reset',
    ],
    ['a completed Waggle', { outcome: 'success', newMessages: [] }, undefined],
    ['a cancelled Waggle', { outcome: 'aborted' }, undefined],
  ])('reports %s', (_case, result, expected) => {
    expect(explicitWaggleFailureCode(result)).toBe(expected)
  })
})

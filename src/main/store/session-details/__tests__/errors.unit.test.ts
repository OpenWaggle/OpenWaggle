import { describe, expect, it } from 'vitest'
import { describeError } from '../errors'

describe('session detail error helpers', () => {
  it('normalizes unknown thrown values', () => {
    const error = new Error('missing file')
    Object.defineProperty(error, 'code', { value: 'ENOENT' })

    expect(describeError(error)).toBe('missing file')
    expect(describeError('plain failure')).toBe('plain failure')
  })
})

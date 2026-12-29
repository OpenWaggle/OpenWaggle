import { describe, expect, it } from 'vitest'
import { decodeCheckHostSnapshot } from '../visualization-check-snapshot'

const SNAPSHOT = {
  bootstrapped: true,
  ready: true,
  endReason: null,
  errors: [],
  repeatedErrors: 0,
  height: 420,
  sourceError: null,
  pingsAnswered: 1,
  pingPending: false,
}

describe("the check page's snapshot read back from the browser", () => {
  it('decodes a snapshot', () => {
    expect(decodeCheckHostSnapshot(SNAPSHOT)).toEqual(SNAPSHOT)
  })

  it('says "missing" before the page script ran', () => {
    expect(decodeCheckHostSnapshot('missing')).toBe('missing')
  })

  it.each([
    undefined,
    null,
    'nope',
    4,
    { ...SNAPSHOT, ready: 'yes' },
    { ...SNAPSHOT, endReason: 'gone' },
  ])('is null for %j', (value) => {
    expect(decodeCheckHostSnapshot(value)).toBeNull()
  })

  it('keeps the end reason and the errors that are errors', () => {
    const error = { kind: 'script-error', phase: 'load', errorType: 'unknown', message: 'x' }
    const decoded = decodeCheckHostSnapshot({
      ...SNAPSHOT,
      endReason: 'unresponsive',
      errors: [error, { kind: 'other' }, 3],
    })
    expect(decoded).not.toBeNull()
    expect(decoded).not.toBe('missing')
    expect(decoded === null || decoded === 'missing' ? null : decoded.endReason).toBe(
      'unresponsive',
    )
    expect(decoded === null || decoded === 'missing' ? null : decoded.errors).toEqual([error])
  })
})

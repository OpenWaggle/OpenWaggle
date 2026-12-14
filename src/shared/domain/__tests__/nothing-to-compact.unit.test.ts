import { describe, expect, it } from 'vitest'
import {
  asNothingToCompact,
  isNothingToCompact,
  NOTHING_TO_COMPACT_MESSAGE,
  NothingToCompactError,
} from '../nothing-to-compact'
import { sessionHostErrorKindForThrownCode } from '../session-host-refusals'

describe('a Session too small to compact', () => {
  it("turns Pi's refusal into the coded one, and leaves any other failure as it is", () => {
    const coded = asNothingToCompact(new Error(NOTHING_TO_COMPACT_MESSAGE))
    expect(coded).toBeInstanceOf(NothingToCompactError)
    expect(coded).toMatchObject({ code: 'nothing_to_compact', message: NOTHING_TO_COMPACT_MESSAGE })

    const other = new Error('Already compacted')
    expect(asNothingToCompact(other)).toBe(other)
  })

  it('is a conflict, not an internal failure, wherever it is in the cause chain', () => {
    expect(sessionHostErrorKindForThrownCode('nothing_to_compact')).toBe('conflict')
    const wrapped = new Error('relayed', { cause: new NothingToCompactError() })
    expect(isNothingToCompact(wrapped)).toBe(true)
    expect(isNothingToCompact(new Error(NOTHING_TO_COMPACT_MESSAGE))).toBe(false)
    expect(isNothingToCompact(null)).toBe(false)
  })
})

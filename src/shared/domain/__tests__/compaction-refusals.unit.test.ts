import { describe, expect, it } from 'vitest'
import {
  ALREADY_COMPACTED_MESSAGE,
  asCompactionRefusal,
  CompactionRefusedError,
  compactionRefusalOutcome,
  NOTHING_TO_COMPACT_MESSAGE,
  nothingToCompactError,
} from '../compaction-refusals'
import { sessionHostErrorKindForThrownCode } from '../session-host-refusals'

describe('compactions Pi refuses as nothing new to compact', () => {
  it.each([
    [NOTHING_TO_COMPACT_MESSAGE, 'nothing_to_compact', 'nothing-to-compact'],
    [ALREADY_COMPACTED_MESSAGE, 'already_compacted', 'already-compacted'],
  ] as const)("turns Pi's %j into code %s and outcome %s", (message, code, status) => {
    const coded = asCompactionRefusal(new Error(message))
    expect(coded).toBeInstanceOf(CompactionRefusedError)
    expect(coded).toMatchObject({ code, message })
    expect(sessionHostErrorKindForThrownCode(code)).toBe('conflict')
    expect(compactionRefusalOutcome(new Error('relayed', { cause: coded }))).toEqual({
      status,
      message,
    })
  })

  it("leaves any other failure as it is, and finds no outcome in it or in Pi's bare sentence", () => {
    const other = new Error('Compaction failed: 503 Service Unavailable')
    expect(asCompactionRefusal(other)).toBe(other)
    expect(compactionRefusalOutcome(other)).toBeUndefined()
    expect(compactionRefusalOutcome(new Error(ALREADY_COMPACTED_MESSAGE))).toBeUndefined()
    expect(compactionRefusalOutcome(null)).toBeUndefined()
  })

  it("gives a Session that never ran Pi's nothing-to-compact refusal", () => {
    expect(nothingToCompactError()).toMatchObject({
      code: 'nothing_to_compact',
      message: NOTHING_TO_COMPACT_MESSAGE,
    })
  })
})

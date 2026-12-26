import { describe, expect, it } from 'vitest'
import { mergeSentenceLead, mergeSentenceShortLead } from '../detail-words'

describe('the header’s merge sentence', () => {
  it('names the author and the commits on a wide header', () => {
    expect(mergeSentenceLead('open', 'mkoval', 3)).toBe('mkoval wants to merge 3 commits into')
    expect(mergeSentenceLead('merged', 'mkoval', 1)).toBe('1 commit by mkoval merged into')
  })

  it('leaves the author out on a narrow header, and keeps whether it merged', () => {
    expect(mergeSentenceShortLead('draft', 27)).toBe('27 commits into')
    expect(mergeSentenceShortLead('merged', 14)).toBe('14 commits merged into')
    expect(mergeSentenceShortLead('open', null)).toBe('Its commits into')
  })
})

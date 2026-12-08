import { describe, expect, it } from 'vitest'
import { nulSeparatedEntries } from '../git-output-stream'

describe('NUL-separated Git output read in pieces', () => {
  it('keeps an entry, or a UTF-8 character, that straddles two pieces whole', () => {
    const entries: string[] = []
    const reader = nulSeparatedEntries((entry) => entries.push(entry))
    const bytes = Buffer.from('a.txt\0caf\u00e9/\u65e5\u672c.md\0last', 'utf8')
    // Split inside the two-byte é and inside the second path.
    const cut = bytes.indexOf(0xa9)

    reader.push(bytes.subarray(0, cut))
    reader.push(bytes.subarray(cut, cut + 3))
    reader.push(bytes.subarray(cut + 3))
    reader.end()

    expect(entries).toEqual(['a.txt', 'caf\u00e9/\u65e5\u672c.md', 'last'])
  })
})

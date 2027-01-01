import { describe, expect, it } from 'vitest'
import { oldRanges } from '../working-tree-item-mutations'

describe('oldRanges', () => {
  it('reads the old-side lines each hunk covers, inclusive', () => {
    const patch = ['@@ -5,3 +5,3 @@ fn', '-a', '@@ -30 +30 @@', '-b', '@@ -12,0 +13,2 @@', ''].join(
      '\n',
    )

    expect(oldRanges(patch)).toEqual([
      { start: 5, end: 7 },
      { start: 30, end: 30 },
      { start: 12, end: 12 },
    ])
  })

  it('finds nothing in text without hunk headers', () => {
    expect(oldRanges('\u001b[36m@@ -3 +3 @@\u001b[m')).toEqual([])
  })
})

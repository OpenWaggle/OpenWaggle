import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { shownDiffCounts } from '@/shared/lib/diff-counts'
import { DiffStatLabel } from '../DiffStatLabel'

/*
 * The chat's diff stat writes the count rule out instead of importing `diff-counts.ts`: shared by
 * the chat surface and the lazy diff surfaces, the module was a chunk of its own, one more request
 * before a chat is ready (#610 after #611). Its copy must say what `shownDiffCounts` says, with
 * its compact numbers.
 */
describe('DiffStatLabel counts', () => {
  it.each([
    [0, 0, '', ''],
    [1, 0, '+1', '-0'],
    [0, 2, '+0', '-2'],
    [3, 4, '+3', '-4'],
    [1500, 0, '+1.5k', '-0'],
  ])('show %i and %i as shownDiffCounts does', (additions, deletions, plus, minus) => {
    const { container } = render(<DiffStatLabel additions={additions} deletions={deletions} />)

    const sides = [...container.querySelectorAll('[aria-hidden="true"]')].map(
      (side) => side.textContent,
    )
    const format = (count: number) => (count === 1500 ? '1.5k' : String(count))
    const shown = shownDiffCounts(additions, deletions, format)
    expect(sides).toEqual([plus, minus])
    expect(sides).toEqual([shown.additions ?? '', shown.deletions ?? ''])
  })
})

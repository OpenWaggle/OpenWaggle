import type { SelectedLineRange } from '@pierre/diffs'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { codeViewItemId } from '../../lib/code-view-items'
import { useDiffCodeSelection } from '../useDiffCodeSelection'

/*
 * The diff view's selected lines as the comment they open, for the Changes panel's agent review
 * and the Code tab's line comments. Each test names the production line it was checked against.
 */

const PATH = 'src/app.ts'

function select(range: SelectedLineRange) {
  const onSetActiveComment = vi.fn()
  const { result } = renderHook(() =>
    useDiffCodeSelection(new Map([[PATH, '@@ -1 +1 @@']]), onSetActiveComment),
  )
  const [, change] = result.current
  act(() => change({ id: codeViewItemId(PATH), range }))
  return onSetActiveComment.mock.calls
}

describe('useDiffCodeSelection', () => {
  it('covers the lines of a range on one side, either way it was dragged', () => {
    expect(select({ start: 14, end: 12, side: 'additions', endSide: 'additions' })).toEqual([
      [{ filePath: PATH, line: 12, endLine: 14, lineType: 'add' }],
    ])
    expect(select({ start: 3, end: 5, side: 'deletions' })).toEqual([
      [{ filePath: PATH, line: 3, endLine: 5, lineType: 'remove' }],
    ])
  })

  // Checked against `const crosses = range.side !== endSide` in useDiffCodeSelection.ts.
  it('puts a range from one side to the other on its end line and that line’s side', () => {
    expect(select({ start: 40, end: 12, side: 'deletions', endSide: 'additions' })).toEqual([
      [{ filePath: PATH, line: 12, endLine: 12, lineType: 'add' }],
    ])
    expect(select({ start: 2, end: 9, side: 'additions', endSide: 'deletions' })).toEqual([
      [{ filePath: PATH, line: 9, endLine: 9, lineType: 'remove' }],
    ])
  })
})

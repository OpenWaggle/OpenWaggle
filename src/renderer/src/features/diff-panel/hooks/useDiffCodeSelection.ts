import type { CodeViewLineSelection, SelectedLineRange } from '@pierre/diffs'
import { useCallback, useState } from 'react'
import { codeViewItemId } from '../lib/code-view-items'
import type { ReviewCommentLocation } from '../state/review-store'

function selectedFilePath(paths: Iterable<string>, itemId: string) {
  return [...paths].find((path) => codeViewItemId(path) === itemId)
}

/**
 * The lines a comment can cover. A range on one side stays as dragged. A range from one side to the
 * other has no line numbers in common, and a review comment carries one side, so it narrows to its
 * end line on that line's side: the view highlights the line the comment goes on.
 */
function oneSide(range: SelectedLineRange) {
  const endSide = range.endSide ?? range.side
  if (endSide === undefined || range.side === endSide) return range
  const narrowed: SelectedLineRange = { start: range.end, end: range.end, side: endSide, endSide }
  return narrowed
}

/** The lines a range on one side covers, either way it was dragged. */
function commentLocation(filePath: string, range: SelectedLineRange) {
  const location: ReviewCommentLocation = {
    filePath,
    line: Math.min(range.start, range.end),
    endLine: Math.max(range.start, range.end),
    lineType: (range.endSide ?? range.side) === 'deletions' ? 'remove' : 'add',
  }
  return location
}

export function useDiffCodeSelection(
  patchByPath: ReadonlyMap<string, string>,
  onSetActiveComment: (location: ReviewCommentLocation | null) => void,
) {
  const [selection, setSelection] = useState<CodeViewLineSelection | null>(null)
  const handleSelectionChange = useCallback(
    (next: CodeViewLineSelection | null) => {
      if (next === null) {
        setSelection(null)
        onSetActiveComment(null)
        return
      }
      const range = oneSide(next.range)
      setSelection({ ...next, range })
      const filePath = selectedFilePath(patchByPath.keys(), next.id)
      if (filePath === undefined) return
      onSetActiveComment(commentLocation(filePath, range))
    },
    [onSetActiveComment, patchByPath],
  )
  return [selection, handleSelectionChange] as const
}

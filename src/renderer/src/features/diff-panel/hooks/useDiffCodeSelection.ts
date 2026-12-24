import type { CodeViewLineSelection, SelectedLineRange } from '@pierre/diffs'
import { useCallback, useState } from 'react'
import { codeViewItemId } from '../lib/code-view-items'
import type { ReviewCommentLocation } from '../state/review-store'

function selectedFilePath(paths: Iterable<string>, itemId: string) {
  return [...paths].find((path) => codeViewItemId(path) === itemId)
}

/**
 * The lines a comment covers. A range on one side covers its lines; a range from one side to the
 * other has no line numbers in common, so the comment sits on its end line and that line's side:
 * a review comment carries one side.
 */
function commentLocation(filePath: string, range: SelectedLineRange) {
  const endSide = range.endSide ?? range.side
  const crosses = range.side !== endSide
  const start = crosses ? range.end : Math.min(range.start, range.end)
  const end = crosses ? range.end : Math.max(range.start, range.end)
  const location: ReviewCommentLocation = {
    filePath,
    line: start,
    endLine: end,
    lineType: endSide === 'deletions' ? 'remove' : 'add',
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
      setSelection(next)
      if (next === null) {
        onSetActiveComment(null)
        return
      }
      const filePath = selectedFilePath(patchByPath.keys(), next.id)
      if (filePath === undefined) return
      onSetActiveComment(commentLocation(filePath, next.range))
    },
    [onSetActiveComment, patchByPath],
  )
  return [selection, handleSelectionChange] as const
}

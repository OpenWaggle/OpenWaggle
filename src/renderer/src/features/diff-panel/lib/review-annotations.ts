import type { ReviewAnnotationMetadata } from '@/features/diff-panel/lib/code-view-items'
import type { ReviewCommentWithSnippet } from '@/features/diff-panel/lib/review-comment-payload'
import type { ReviewCommentLocation } from '@/features/diff-panel/state/review-store'

/**
 * Annotations anchor to the additions side unless the comment targets a removed
 * line: a review of the agent's work is almost always about the new code.
 */
function annotationSide(lineType: ReviewCommentLocation['lineType']) {
  return lineType === 'remove' ? ('deletions' as const) : ('additions' as const)
}

/** Where each saved comment and the open composer draw on the diff, by file. */
export function buildAnnotationsByPath(
  comments: readonly ReviewCommentWithSnippet[],
  draft: ReviewCommentLocation | null,
) {
  const byPath = new Map<string, ReviewAnnotationMetadataAnnotation[]>()
  const push = (filePath: string, annotation: ReviewAnnotationMetadataAnnotation) => {
    const existing = byPath.get(filePath)
    if (existing === undefined) {
      byPath.set(filePath, [annotation])
      return
    }
    existing.push(annotation)
  }

  for (const comment of comments) {
    push(comment.filePath, {
      /*
       * Honour the side the comment was written against, as the draft marker already does. Pinning
       * saved markers to the additions column moved a comment on a deleted line onto unrelated
       * code at the same line number, while the payload still named the old line.
       */
      side: annotationSide(comment.lineType ?? 'add'),
      lineNumber: comment.endLine,
      metadata: { kind: 'pending', filePath: comment.filePath, commentId: comment.id },
    })
  }

  if (draft !== null) {
    push(draft.filePath, {
      side: annotationSide(draft.lineType),
      lineNumber: draft.endLine ?? draft.line,
      metadata: { kind: 'draft', filePath: draft.filePath },
    })
  }

  return byPath
}

interface ReviewAnnotationMetadataAnnotation {
  side: 'additions' | 'deletions'
  lineNumber: number
  metadata: ReviewAnnotationMetadata
}

import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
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

/** Where each saved comment, PR/MR thread, PR/MR draft, and open composer draw on the diff. */
export function buildAnnotationsByPath(
  comments: readonly ReviewCommentWithSnippet[],
  draft: ReviewCommentLocation | null,
  remoteThreads: readonly ChangeRequestReviewThread[] = [],
  prDraftComments: readonly ChangeRequestReviewDraftComment[] = [],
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

  for (const thread of remoteThreads) {
    if (thread.path === null || thread.line === null || thread.line <= 0) continue
    push(thread.path, {
      side: thread.side === 'left' ? 'deletions' : 'additions',
      lineNumber: thread.line,
      metadata: {
        kind: 'thread',
        filePath: thread.path,
        threadId: thread.id,
      },
    })
  }

  for (const prDraft of prDraftComments) {
    push(prDraft.path, {
      side: prDraft.side === 'left' ? 'deletions' : 'additions',
      lineNumber: prDraft.line,
      metadata: {
        kind: 'pr-draft',
        filePath: prDraft.path,
        commentId: prDraft.id,
      },
    })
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

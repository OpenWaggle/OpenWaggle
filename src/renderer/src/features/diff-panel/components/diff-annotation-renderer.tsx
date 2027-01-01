import type { CodeViewItem } from '@pierre/diffs'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import { MessageSquare } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { ReviewAnnotationMetadata } from '@/features/diff-panel/lib/code-view-items'
import { Button } from '@/shared/ui/Button'
import type { DiffCodeViewReview } from './DiffCodeView'
import type { LocalHunkActionHandlers } from '../lib/hunk-actions'
import { HunkActionsBar } from './HunkActionsBar'
import { InlineComment } from './InlineComment'
import { InlineReviewThread } from './InlineReviewThread'
import { PendingComment } from './PendingComment'

const DRAFT_CARD_WIDTH_STYLE: CSSProperties & { '--diff-comment-width': string } = {
  '--diff-comment-width': 'min(42rem, calc(100cqw - 3rem))',
}

function filePathOfItem(item: CodeViewItem<ReviewAnnotationMetadata>) {
  return item.type === 'diff' ? item.fileDiff.name : item.file.name
}

function InlinePrDraftCard({
  comment,
  noun,
  onDelete,
}: {
  readonly comment: ChangeRequestReviewDraftComment
  readonly noun: 'PR' | 'MR'
  readonly onDelete?: () => void
}) {
  return (
    <div
      className="sticky left-0 flex w-(--diff-comment-width) flex-col gap-1.5 border-y border-border bg-diff-header-bg px-3 py-2 font-sans"
      style={DRAFT_CARD_WIDTH_STYLE}
    >
      <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
        <MessageSquare className="size-3 shrink-0 text-text-tertiary" aria-hidden="true" />
        <span>Line {comment.line}</span>
        <span className="rounded-sm bg-bg-tertiary px-1 font-medium text-text-secondary">
          {noun} draft
        </span>
        {onDelete ? (
          <Button variant="ghost" size="xs" className="ml-auto" onClick={onDelete}>
            Delete
          </Button>
        ) : null}
      </div>
      <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">{comment.body}</p>
    </div>
  )
}

function renderThreadAnnotation(review: DiffCodeViewReview, threadId: string | undefined) {
  const remote = review.remote
  const thread = remote?.threads.find((entry) => entry.id === threadId)
  if (!remote || !thread) return null
  return (
    <InlineReviewThread
      thread={thread}
      canReply={remote.canReply === true}
      canResolve={remote.canResolve === true}
      {...(remote.onReplyToThread === undefined ? {} : { onReply: remote.onReplyToThread })}
      {...(remote.onToggleResolveThread === undefined
        ? {}
        : { onToggleResolve: remote.onToggleResolveThread })}
      {...(remote.onAskAgentThread === undefined ? {} : { onAskAgent: remote.onAskAgentThread })}
    />
  )
}

function renderPrDraftAnnotation(review: DiffCodeViewReview, commentId: string | undefined) {
  const remote = review.remote
  const prDraft = remote?.draftComments?.find((entry) => entry.id === commentId)
  if (!remote || !prDraft) return null
  return (
    <InlinePrDraftCard
      comment={prDraft}
      noun={remote.changeRequestNoun ?? 'PR'}
      {...(remote.onDeleteDraftComment === undefined
        ? {}
        : { onDelete: () => void remote.onDeleteDraftComment?.(prDraft.id) })}
    />
  )
}

function renderDraftComposerAnnotation(
  review: DiffCodeViewReview,
  item: CodeViewItem<ReviewAnnotationMetadata>,
  patchByPath: ReadonlyMap<string, string>,
) {
  const location = review.activeCommentLocation
  if (location === null || location.filePath !== filePathOfItem(item)) return null
  const patch = patchByPath.get(location.filePath) ?? ''
  const onAddToChangeRequest = review.remote?.onAddToChangeRequest
  return (
    <InlineComment
      startLine={location.line}
      endLine={location.endLine ?? location.line}
      hasPendingReview={review.comments.length > 0}
      onAddSingleComment={(content) => review.onAddSingleComment(location, content, patch)}
      onAddToReview={(content) => review.onAddToReview(location, content, patch)}
      {...(onAddToChangeRequest === undefined
        ? {}
        : {
            onAddToChangeRequest: (content: string) => onAddToChangeRequest(location, content),
            changeRequestNoun: review.remote?.changeRequestNoun ?? 'PR',
          })}
      onCancel={() => review.onSetActiveComment(null)}
    />
  )
}

export function renderDiffAnnotation(
  metadata: ReviewAnnotationMetadata,
  item: CodeViewItem<ReviewAnnotationMetadata>,
  review: DiffCodeViewReview,
  patchByPath: ReadonlyMap<string, string>,
  hunkActions?: LocalHunkActionHandlers | null,
) {
  if (metadata.kind === 'hunk-actions') {
    return !hunkActions || metadata.hunkIndex === undefined ? null : (
      <HunkActionsBar
        filePath={metadata.filePath}
        hunkIndex={metadata.hunkIndex}
        hunkActions={hunkActions}
      />
    )
  }
  if (metadata.kind === 'thread') return renderThreadAnnotation(review, metadata.threadId)
  if (review.renderAnnotation !== undefined) return review.renderAnnotation(metadata)
  if (metadata.kind === 'pr-draft') return renderPrDraftAnnotation(review, metadata.commentId)
  if (metadata.kind === 'pending') {
    const comment = review.comments.find((entry) => entry.id === metadata.commentId)
    return comment === undefined ? null : (
      <PendingComment comment={comment} onRemove={() => review.onRemoveComment(comment.id)} />
    )
  }
  return renderDraftComposerAnnotation(review, item, patchByPath)
}

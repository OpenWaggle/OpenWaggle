import { MessageSquare } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useState } from 'react'
import { formatLineRange } from '@/features/diff-panel/lib/review-comment-payload'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'

interface InlineCommentProps {
  readonly startLine: number
  readonly endLine: number
  /** Once a Review is open, the batch action reads "Add to review". */
  readonly hasPendingReview: boolean
  readonly onAddSingleComment: (content: string) => void
  readonly onAddToReview: (content: string) => void
  /** Optional dual-destination action to save a draft comment to the linked PR/MR. */
  readonly onAddToChangeRequest?: (content: string) => void | Promise<void>
  /** Provider-specific Change request short noun (`PR` or `MR`). */
  readonly changeRequestNoun?: 'PR' | 'MR'
  readonly onCancel: () => void
}

/**
 * Dual-destination composer for a new line comment, mounted in Pierre's annotation slot.
 *
 * Offers universal "Send to agent" / "Add to review" actions alongside "Add to PR" / "Add to MR"
 * whenever an open/draft Change request is linked to the diff.
 */
const TEXTAREA_ROWS = 3
const COMMENT_WIDTH_STYLE: CSSProperties & { '--diff-comment-width': string } = {
  '--diff-comment-width': 'min(40rem, calc(100cqw - 4rem))',
}

export function InlineComment({
  startLine,
  endLine,
  hasPendingReview,
  onAddSingleComment,
  onAddToReview,
  onAddToChangeRequest,
  changeRequestNoun = 'PR',
  onCancel,
}: InlineCommentProps) {
  const [content, setContent] = useState('')
  const trimmed = content.trim()
  const canSubmit = trimmed !== ''

  function handleSendToAgent() {
    if (!canSubmit) return
    onAddSingleComment(trimmed)
    setContent('')
  }

  function handleAddToReview() {
    if (!canSubmit) return
    onAddToReview(trimmed)
    setContent('')
  }

  function handleAddToChangeRequest() {
    if (!canSubmit || !onAddToChangeRequest) return
    void onAddToChangeRequest(trimmed)
    setContent('')
  }

  return (
    <div
      className="sticky left-0 flex w-(--diff-comment-width) flex-col gap-2 border-y border-border bg-diff-header-bg px-3 py-2 font-sans"
      style={COMMENT_WIDTH_STYLE}
    >
      <div className="flex items-center gap-1.5">
        <MessageSquare className="size-3 shrink-0 text-text-tertiary" aria-hidden="true" />
        <span className="text-xs text-text-tertiary">
          Comment on {formatLineRange(startLine, endLine)}
        </span>
      </div>

      <Textarea
        autoFocus
        value={content}
        onChange={(event) => setContent(event.target.value)}
        placeholder="Leave feedback on this change…"
        rows={TEXTAREA_ROWS}
        className="text-xs"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
            return
          }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            if (hasPendingReview) handleAddToReview()
            else handleSendToAgent()
          }
        }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="unstyled"
          type="button"
          onClick={onCancel}
          className="h-6.5 rounded-md px-2 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          Cancel
        </Button>
        {onAddToChangeRequest ? (
          <Button
            variant="unstyled"
            type="button"
            onClick={handleAddToChangeRequest}
            disabled={!canSubmit}
            className="h-6.5 rounded-md border border-button-border px-2.5 text-xs text-text-secondary transition-opacity hover:bg-bg-hover disabled:opacity-40"
          >
            Add to {changeRequestNoun}
          </Button>
        ) : null}
        <Button
          variant="unstyled"
          type="button"
          onClick={handleSendToAgent}
          disabled={!canSubmit}
          className="h-6.5 rounded-md border border-button-border px-2.5 text-xs text-text-secondary transition-opacity hover:bg-bg-hover disabled:opacity-40"
        >
          Send to agent
        </Button>
        <Button
          variant="unstyled"
          type="button"
          onClick={handleAddToReview}
          disabled={!canSubmit}
          className="h-6.5 rounded-md border border-accent bg-diff-stage-bg px-2.5 text-xs font-medium text-accent transition-opacity disabled:opacity-40"
        >
          {hasPendingReview ? 'Add to review' : 'Start a review'}
        </Button>
      </div>
    </div>
  )
}

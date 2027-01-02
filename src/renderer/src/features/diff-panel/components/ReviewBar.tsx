import { ArrowDown, MessageSquare, Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'

export interface ReviewBarRemoteContext {
  readonly unresolvedThreadCount: number
  readonly onJumpNextUnresolved?: () => void
  readonly prDraftCount: number
  readonly changeRequestNoun: 'PR' | 'MR'
  readonly onOpenChangeRequestReview?: () => void
}

interface ReviewBarProps {
  readonly commentCount: number
  readonly summary: string
  readonly onSummaryChange: (summary: string) => void
  readonly onSubmit: () => void | Promise<void>
  readonly onDiscard: () => void
  readonly remote?: ReviewBarRemoteContext | null
}

const TEXTAREA_ROWS = 3

function ReviewSummaryDrawer({
  summary,
  commentLabel,
  onSummaryChange,
  onBack,
  onSubmit,
}: {
  readonly summary: string
  readonly commentLabel: string
  readonly onSummaryChange: (summary: string) => void
  readonly onBack: () => void
  readonly onSubmit: () => void
}) {
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
      <label htmlFor="review-summary" className="text-xs font-medium text-text-secondary">
        Overall instructions <span className="text-text-muted">(optional)</span>
      </label>
      <Textarea
        id="review-summary"
        autoFocus
        value={summary}
        onChange={(event) => onSummaryChange(event.target.value)}
        placeholder="Frame the review for the agent — e.g. “these all need tests first”"
        rows={TEXTAREA_ROWS}
        className="text-xs"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onBack()
            return
          }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            onSubmit()
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="unstyled"
          type="button"
          onClick={onBack}
          className="h-6.5 rounded-md px-2 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          Back
        </Button>
        <Button
          variant="unstyled"
          type="button"
          onClick={onSubmit}
          className="flex h-6.5 items-center gap-1.5 rounded-md border border-accent bg-diff-stage-bg px-2.5 text-xs font-medium text-accent"
        >
          <Send className="size-3" aria-hidden="true" />
          Send to agent · {commentLabel}
        </Button>
      </div>
    </div>
  )
}

function ReviewBarLeft({
  commentCount,
  commentLabel,
  prDraftCount,
  prDraftLabel,
  unresolvedThreadCount,
  onJumpNextUnresolved,
}: {
  readonly commentCount: number
  readonly commentLabel: string
  readonly prDraftCount: number
  readonly prDraftLabel: string
  readonly unresolvedThreadCount: number
  readonly onJumpNextUnresolved?: () => void
}) {
  return (
    <div className="flex items-center gap-2.5">
      {unresolvedThreadCount > 0 ? (
        <Button
          variant="ghost"
          size="xs"
          leftIcon={<ArrowDown className="size-3" aria-hidden="true" />}
          onClick={onJumpNextUnresolved}
        >
          Next unresolved ({unresolvedThreadCount})
        </Button>
      ) : null}
      {commentCount > 0 ? (
        <div className="flex items-center gap-1.5">
          <MessageSquare className="size-3.5 text-accent" aria-hidden="true" />
          <span className="text-xs font-medium text-text-primary">{commentLabel}</span>
        </div>
      ) : null}
      {prDraftCount > 0 ? (
        <span className="text-xs text-text-secondary">{prDraftLabel}</span>
      ) : null}
    </div>
  )
}

function ReviewBarActions({
  commentCount,
  prDraftCount,
  changeRequestNoun,
  onOpenChangeRequestReview,
  isSubmitOpen,
  onDiscard,
  onToggleSubmit,
}: {
  readonly commentCount: number
  readonly prDraftCount: number
  readonly changeRequestNoun: 'PR' | 'MR'
  readonly onOpenChangeRequestReview?: () => void
  readonly isSubmitOpen: boolean
  readonly onDiscard: () => void
  readonly onToggleSubmit: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      {prDraftCount > 0 && onOpenChangeRequestReview ? (
        <Button variant="secondary" size="xs" onClick={onOpenChangeRequestReview}>
          Submit {changeRequestNoun} review
        </Button>
      ) : null}
      {commentCount > 0 ? (
        <>
          <Button
            variant="unstyled"
            type="button"
            onClick={onDiscard}
            className="flex h-6.5 items-center gap-1 rounded-md px-2 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
          >
            <Trash2 className="size-3" aria-hidden="true" />
            Discard review
          </Button>
          <Button
            variant="unstyled"
            type="button"
            onClick={onToggleSubmit}
            aria-expanded={isSubmitOpen}
            className="flex h-6.5 items-center gap-1.5 rounded-md border border-accent bg-diff-stage-bg px-3 text-xs font-medium text-accent"
          >
            <Send className="size-3" aria-hidden="true" />
            Submit review
          </Button>
        </>
      ) : null}
    </div>
  )
}

function reviewBarMeta(commentCount: number, remote: ReviewBarRemoteContext | null) {
  const unresolvedThreadCount = remote?.unresolvedThreadCount ?? 0
  const prDraftCount = remote?.prDraftCount ?? 0
  const changeRequestNoun = remote?.changeRequestNoun ?? 'PR'
  return {
    visible: commentCount > 0 || unresolvedThreadCount > 0 || prDraftCount > 0,
    unresolvedThreadCount,
    prDraftCount,
    changeRequestNoun,
    commentLabel: `${String(commentCount)} pending comment${commentCount === 1 ? '' : 's'}`,
    prDraftLabel: `${String(prDraftCount)} ${changeRequestNoun} draft${prDraftCount === 1 ? '' : 's'}`,
  }
}

/**
 * Contextual docked review bar. Absent until pending comments, PR/MR drafts, or unresolved threads
 * exist so a clean diff carries no extra chrome.
 */
export function ReviewBar({
  commentCount,
  summary,
  onSummaryChange,
  onSubmit,
  onDiscard,
  remote = null,
}: ReviewBarProps) {
  const [isSubmitOpen, setIsSubmitOpen] = useState(false)
  const meta = reviewBarMeta(commentCount, remote)
  if (!meta.visible) return null

  return (
    <div className="relative shrink-0 border-t border-accent/30 bg-diff-highlight-bg">
      {isSubmitOpen && commentCount > 0 ? (
        <ReviewSummaryDrawer
          summary={summary}
          commentLabel={meta.commentLabel}
          onSummaryChange={onSummaryChange}
          onBack={() => setIsSubmitOpen(false)}
          onSubmit={() => {
            setIsSubmitOpen(false)
            void onSubmit()
          }}
        />
      ) : null}

      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 px-4 py-1.5">
        <ReviewBarLeft
          commentCount={commentCount}
          commentLabel={meta.commentLabel}
          prDraftCount={meta.prDraftCount}
          prDraftLabel={meta.prDraftLabel}
          unresolvedThreadCount={meta.unresolvedThreadCount}
          {...(remote?.onJumpNextUnresolved === undefined
            ? {}
            : { onJumpNextUnresolved: remote.onJumpNextUnresolved })}
        />
        <ReviewBarActions
          commentCount={commentCount}
          prDraftCount={meta.prDraftCount}
          changeRequestNoun={meta.changeRequestNoun}
          {...(remote?.onOpenChangeRequestReview === undefined
            ? {}
            : { onOpenChangeRequestReview: remote.onOpenChangeRequestReview })}
          isSubmitOpen={isSubmitOpen}
          onDiscard={onDiscard}
          onToggleSubmit={() => setIsSubmitOpen((open) => !open)}
        />
      </div>
    </div>
  )
}

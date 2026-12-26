import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import { MessageSquare } from 'lucide-react'
import { type CSSProperties, useId } from 'react'
import type { DiffCodeViewReview } from '@/features/diff-panel/components'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { Button } from '@/shared/ui/Button'
import { Spinner } from '@/shared/ui/Spinner'
import { Textarea } from '@/shared/ui/Textarea'
import { isPlaced, lineRangeText, type PatchLines, toReviewComment } from './draft-lines'
import type { ReviewDrafts } from './use-review-drafts'

const TEXTAREA_ROWS = 3
/** As the Changes panel's comments: bounded by the diff's visible width, not its longest line. */
const COMMENT_WIDTH_STYLE: CSSProperties & { '--diff-comment-width': string } = {
  '--diff-comment-width': 'min(40rem, calc(100cqw - 4rem))',
}
/** An action that cannot act yet stays focusable and reads as off, as the detail's composers do. */
const OFF_ACTION_CLASS = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
/** An action that waits for its write: it says so instead of reading as off. */
const PENDING_ACTION_CLASS = 'aria-disabled:cursor-progress aria-disabled:opacity-60'
const CARD_CLASS =
  'sticky left-0 flex w-(--diff-comment-width) flex-col gap-2 border-y border-border bg-diff-header-bg px-3 py-2'

function CommentHeading({ text, draft }: { readonly text: string; readonly draft: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
      <MessageSquare className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
      {draft ? (
        <span className="shrink-0 rounded-sm bg-bg-tertiary px-1 font-medium text-accent">
          Draft
        </span>
      ) : null}
    </span>
  )
}

/** The comment being written, on a new range or in place of the comment it edits. */
function DraftComposer({
  drafts,
  heading,
}: {
  readonly drafts: ReviewDrafts
  readonly heading: string
}) {
  const reasonId = useId()
  const { editor } = drafts.state
  if (editor === null) return null
  const { saving, error } = drafts.state
  const moved = drafts.moved !== null
  const empty = editor.text.trim() === '' || moved
  const onKeyDown = composerKeyDown({ save: drafts.save, cancel: drafts.cancel })
  return (
    <div className={CARD_CLASS} style={COMMENT_WIDTH_STYLE}>
      <CommentHeading text={heading} draft={false} />
      <Textarea
        autoFocus
        aria-label={heading}
        value={editor.text}
        rows={TEXTAREA_ROWS}
        className="text-xs"
        placeholder="Leave a comment on this change…"
        onChange={(event) => drafts.write(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {moved ? (
        <p id={reasonId} className="text-xs text-text-secondary">
          Its lines were on the previous commits. Select lines in the new ones to add it.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={drafts.cancel}>
          {moved ? 'Discard' : 'Cancel'}
        </Button>
        <Button
          variant="secondary"
          aria-disabled={empty || saving}
          // A moved comment's reason is the paragraph above, read with the button it keeps off.
          aria-describedby={moved ? reasonId : undefined}
          className={saving ? PENDING_ACTION_CLASS : OFF_ACTION_CLASS}
          leftIcon={saving ? <Spinner size="sm" /> : undefined}
          onClick={empty || saving ? undefined : drafts.save}
        >
          {editor.mode === 'new' ? 'Add to review' : 'Save comment'}
        </Button>
        {error === null ? null : (
          <p role="alert" className="min-w-0 flex-1 text-xs text-error-text">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

/** A saved draft comment, with Edit and Delete; the edit replaces it with the composer. */
export function DraftCommentCard({
  comment,
  drafts,
}: {
  readonly comment: ChangeRequestReviewDraftComment
  readonly drafts: ReviewDrafts
}) {
  const { editor } = drafts.state
  const heading = `Comment on ${lineRangeText(comment)}`
  if (editor?.mode === 'edit' && editor.id === comment.id) {
    return <DraftComposer drafts={drafts} heading={heading} />
  }
  const deletion = drafts.deletion(comment.id)
  return (
    <div className={CARD_CLASS} style={COMMENT_WIDTH_STYLE}>
      <div className="flex items-center gap-1">
        <CommentHeading text={heading} draft />
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="xs" onClick={() => drafts.edit(comment)}>
            Edit
          </Button>
          <Button
            variant="ghost"
            size="xs"
            aria-disabled={deletion.running}
            onClick={deletion.running ? undefined : () => drafts.remove(comment.id)}
          >
            {deletion.running ? 'Deleting…' : 'Delete'}
          </Button>
        </span>
      </div>
      <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">{comment.body}</p>
      {deletion.error === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {deletion.error}
        </p>
      )}
    </div>
  )
}

/**
 * The new comment written before "Load new commits", above the files: it names where it was
 * written, and goes back into the diff when lines of the new commits are selected.
 */
export function MovedDraftComment({ drafts }: { readonly drafts: ReviewDrafts }) {
  const { moved } = drafts
  if (moved === null) return null
  const range = { line: moved.endLine ?? moved.line, startLine: moved.line }
  const heading = `Comment on the previous commits, ${lineRangeText(range)} of ${moved.filePath}`
  return (
    <div className="@container shrink-0 border-b border-border">
      <DraftComposer drafts={drafts} heading={heading} />
    </div>
  )
}

/** The Changes panel's sends to the agent; a review sends its comments on submit instead. */
const sendNothing = () => undefined

/**
 * The diff view's review for one file: its draft comments whose lines the patch still shows, the
 * composer on the selected range, and the selection that opens it.
 */
export function draftReview(drafts: ReviewDrafts, path: string, lines: PatchLines) {
  const placed = drafts.comments.filter(
    (comment) => comment.path === path && isPlaced(comment, lines),
  )
  const { editor } = drafts.state
  const location =
    editor?.mode === 'new' && drafts.moved === null && editor.location.filePath === path
      ? editor.location
      : null
  const review: DiffCodeViewReview = {
    comments: placed.map(toReviewComment),
    activeCommentLocation: location,
    onSetActiveComment: drafts.select,
    onAddSingleComment: sendNothing,
    onAddToReview: sendNothing,
    onRemoveComment: drafts.remove,
    renderAnnotation: (metadata) => {
      if (metadata.kind === 'draft') {
        if (location === null) return null
        const range = { line: location.endLine ?? location.line, startLine: location.line }
        return <DraftComposer drafts={drafts} heading={`Comment on ${lineRangeText(range)}`} />
      }
      const comment = placed.find((entry) => entry.id === metadata.commentId)
      return comment === undefined ? null : <DraftCommentCard comment={comment} drafts={drafts} />
    },
  }
  return review
}

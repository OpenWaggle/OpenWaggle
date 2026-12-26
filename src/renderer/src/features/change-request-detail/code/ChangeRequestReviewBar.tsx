import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { ChangeRequestReviewForm, type ReviewFormProps } from './ChangeRequestReviewForm'
import { lineRangeText } from './draft-lines'
import type { ReviewDrafts } from './use-review-drafts'

const FILLED_BUTTON =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent hover:brightness-110'

function countText(sent: number, refusal: string | null) {
  if (refusal !== null) return refusal
  if (sent === 0) return 'No draft comments. Select lines to comment on them.'
  const comments = sent === 1 ? '1 draft comment' : `${String(sent)} draft comments`
  return `${comments}, kept until you submit the review.`
}

/** Draft comments whose lines are gone from the diff on screen, kept until deleted or submitted. */
function OutdatedComments({
  comments,
  drafts,
}: {
  readonly comments: readonly ChangeRequestReviewDraftComment[]
  readonly drafts: ReviewDrafts
}) {
  return (
    <ul aria-label="Outdated comments" className="space-y-1.5 border-t border-border px-3 py-2">
      {comments.map((comment) => {
        const deletion = drafts.deletion(comment.id)
        return (
          <li key={comment.id} className="flex min-w-0 items-start gap-2 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-text-tertiary" title={comment.path}>
                {comment.path} · {lineRangeText(comment)}
              </p>
              <p className="whitespace-pre-wrap break-words text-text-secondary">{comment.body}</p>
              {deletion.error === null ? null : (
                <p role="alert" className="text-error-text">
                  {deletion.error}
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="xs"
              aria-disabled={deletion.running}
              onClick={deletion.running ? undefined : () => drafts.remove(comment.id)}
            >
              {deletion.running ? 'Deleting…' : 'Delete'}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Opens the form. Filled once there is something to send; until then it does not outshout the
 * code. The open form has its own Submit review and Cancel, so this one is not shown beside it;
 * when the form closes, it comes back with focus, once (`onFocusTaken`).
 */
function SubmitReviewButton({
  filled,
  onFocusTaken,
  onOpen,
}: {
  readonly filled: boolean
  /** Set while the form has just closed: the button takes focus as it mounts, then says so. */
  readonly onFocusTaken: (() => void) | null
  readonly onOpen: () => void
}) {
  return (
    <Button
      ref={
        onFocusTaken === null
          ? null
          : (node) => {
              if (node === null) return
              node.focus()
              onFocusTaken()
            }
      }
      variant={filled ? 'unstyled' : 'secondary'}
      className={filled ? FILLED_BUTTON : undefined}
      onClick={onOpen}
    >
      Submit review
    </Button>
  )
}

/**
 * The review bar (story 41): how many draft comments wait, the outdated ones, and "Submit review"
 * with its form. A review the host takes with no verdict open to the person shows nothing.
 */
export function ChangeRequestReviewBar(
  props: Omit<ReviewFormProps, 'actions' | 'outdated' | 'summary'> & {
    readonly outdated: readonly ChangeRequestReviewDraftComment[]
    readonly onLoadNewCommits: () => void
  },
) {
  const { drafts, verdicts, outdated } = props
  const [formOpen, setFormOpen] = useState(false)
  // Set as the form closes, so the bar's Submit review takes focus as it comes back, and cleared
  // once it has: a later mount for another reason (the verdicts gone and back) leaves focus be.
  const [returnFocus, setReturnFocus] = useState(false)
  const closeForm = () => {
    setFormOpen(false)
    setReturnFocus(true)
  }
  const [outdatedOpen, setOutdatedOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [typed, setTyped] = useState<string | null>(null)
  if (verdicts.length === 0 && drafts.comments.length === 0) return null
  return (
    <section aria-label="Review" className="shrink-0 border-b border-border">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <p className="min-w-0 flex-1 text-xs text-text-secondary">
          {countText(props.sent.length, drafts.refusal?.message ?? null)}
        </p>
        {outdated.length === 0 ? null : (
          <Button
            variant="ghost"
            aria-expanded={outdatedOpen}
            onClick={() => setOutdatedOpen(!outdatedOpen)}
          >
            {outdated.length === 1
              ? '1 outdated comment'
              : `${String(outdated.length)} outdated comments`}
          </Button>
        )}
        {verdicts.length === 0 || formOpen ? null : (
          <SubmitReviewButton
            filled={drafts.comments.length > 0}
            onFocusTaken={returnFocus ? () => setReturnFocus(false) : null}
            onOpen={() => {
              setSubmitted(false)
              setFormOpen(true)
            }}
          />
        )}
      </div>
      {outdatedOpen && outdated.length > 0 ? (
        <OutdatedComments comments={outdated} drafts={drafts} />
      ) : null}
      {formOpen ? (
        <ChangeRequestReviewForm
          {...props}
          outdated={outdated.length}
          summary={{ typed, onType: setTyped }}
          actions={{
            onClose: closeForm,
            onSubmitted: () => {
              closeForm()
              setSubmitted(true)
            },
            onLoadNewCommits: props.onLoadNewCommits,
          }}
        />
      ) : null}
      <p role="status" className={cn('px-3 text-xs text-text-secondary', submitted && 'pb-2')}>
        {submitted ? 'Review submitted.' : ''}
      </p>
    </section>
  )
}

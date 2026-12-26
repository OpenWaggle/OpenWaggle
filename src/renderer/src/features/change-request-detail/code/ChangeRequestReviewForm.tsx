import { matchBy } from '@openwaggle/ts-match'
import type { ChangeRequestReviewVerdict } from '@shared/types/change-request-hosted'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { type Dispatch, type SetStateAction, type SubmitEvent, useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Spinner } from '@/shared/ui/Spinner'
import { Textarea } from '@/shared/ui/Textarea'
import type { CodeTabWords } from './code-tab-words'
import { submittedComment } from './draft-lines'
import type { ReviewDrafts } from './use-review-drafts'

const VERDICT_LABEL: Readonly<Record<ChangeRequestReviewVerdict, string>> = {
  comment: 'Comment',
  approve: 'Approve',
  'request-changes': 'Request changes',
}
/** The one verdict the person may give, said instead of a choice of one. */
const ONLY_VERDICT_TEXT: Readonly<
  Record<ChangeRequestReviewVerdict, (words: CodeTabWords) => string>
> = {
  comment: () => 'This review is a comment.',
  approve: (words) => `This review approves the ${words.noun}.`,
  'request-changes': () => 'This review requests changes.',
}

/**
 * The verdict: a choice where the person may give more than one, as GitHub's review form offers
 * them; with one (an author's own request takes only Comment) no choice is drawn, as t3code does,
 * and a line says what the review will be, since Submit review does not.
 */
function VerdictChoice({
  verdicts,
  verdict,
  pending,
  words,
  onSelect,
}: {
  readonly verdicts: readonly ChangeRequestReviewVerdict[]
  readonly verdict: ChangeRequestReviewVerdict | null
  readonly pending: boolean
  readonly words: CodeTabWords
  readonly onSelect: (verdict: ChangeRequestReviewVerdict) => void
}) {
  const [only] = verdicts
  if (verdicts.length === 1 && only !== undefined) {
    return <p className="text-xs text-text-secondary">{ONLY_VERDICT_TEXT[only](words)}</p>
  }
  return (
    <SegmentedRadioGroup
      label="Verdict"
      options={verdicts.map((value) => ({ value, label: VERDICT_LABEL[value] }))}
      value={verdict}
      pending={pending}
      onSelect={onSelect}
    />
  )
}

const BODY_ROWS = 3

/** Takes focus as it mounts, so the form opened from the bar starts in its summary. */
function focusOnMount(node: HTMLTextAreaElement | null) {
  node?.focus()
}
const FILLED_BUTTON =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent hover:brightness-110'

/** What the last submission answered, as the form shows it. */
type Answer =
  | { readonly kind: 'none' }
  /** At `pin`: once the tab loads the new commits, the alert has said what it had to. */
  | { readonly kind: 'head-moved'; readonly pin: string }
  | { readonly kind: 'refused'; readonly message: string }

const NO_ANSWER: Answer = { kind: 'none' }

export interface ReviewFormProps {
  readonly url: string
  readonly drafts: ReviewDrafts
  readonly verdicts: readonly ChangeRequestReviewVerdict[]
  /** The head the tab shows, which the review is pinned to. */
  readonly pin: string | null
  /** The comments the review sends: those written on the pin whose lines the diff still shows. */
  readonly sent: readonly ChangeRequestReviewDraftComment[]
  readonly outdated: number
  readonly words: CodeTabWords
  /**
   * The summary typed and not saved yet, null for none. The bar holds it, so closing the form or a
   * refused save never loses it. Once the draft keeps it, it goes back to null and the field shows
   * the draft's summary again, as another window may change it.
   */
  readonly summary: {
    readonly typed: string | null
    readonly onType: Dispatch<SetStateAction<string | null>>
  }
  readonly actions: {
    readonly onClose: () => void
    readonly onSubmitted: () => void
    readonly onLoadNewCommits: () => void
  }
}

function outdatedNote(outdated: number) {
  if (outdated === 0) return null
  return outdated === 1
    ? 'One outdated comment is not sent; submitting clears it from the draft.'
    : `${String(outdated)} outdated comments are not sent; submitting clears them from the draft.`
}

/** The answer to keep on screen; a done review closes the form instead. */
function answerOf(result: ChangeRequestWriteResult, pin: string) {
  return matchBy(result, 'status')
    .returnType<Answer | null>()
    .with('done', () => null)
    .with('head-moved', () => ({ kind: 'head-moved', pin }))
    .with('cancelled', () => ({ kind: 'none' }))
    .with('refused', 'failed', (refusal) => ({ kind: 'refused', message: refusal.message }))
    .exhaustive()
}

/** The review's summary and verdict, sent pinned to the tab's head with the draft comments. */
export function ChangeRequestReviewForm(props: ReviewFormProps) {
  const { drafts, verdicts, pin, words, actions } = props
  const { typed, onType } = props.summary
  const { write, pending } = useChangeRequestWrite(props.url)
  const [chosen, setChosen] = useState<ChangeRequestReviewVerdict | null>(null)
  const [answer, setAnswer] = useState<Answer>(NO_ANSWER)
  const body = typed ?? drafts.draft?.body ?? ''
  const verdict = chosen !== null && verdicts.includes(chosen) ? chosen : (verdicts[0] ?? null)

  // The last save of the summary: Cancel blurs the field, and the blur's save answers both.
  const saving = useRef<{ readonly text: string; readonly kept: Promise<boolean> } | null>(null)
  /** Saves the typed summary in the draft once; true once it is kept, false where it was refused. */
  const keepBody = () => {
    if (typed === null) return Promise.resolve(true)
    // Typed back to what the draft holds: nothing to save, and the field follows the draft again,
    // so a summary another window saves later shows here rather than being overwritten.
    if (typed === (drafts.draft?.body ?? '')) {
      onType(null)
      return Promise.resolve(true)
    }
    if (saving.current?.text === typed) return saving.current.kept
    const text = typed
    const kept = drafts.setBody(text).then((result) => {
      // Either way the next change is saved again: a kept text is no longer typed, and a refused
      // one is tried again on the next blur or Cancel.
      saving.current = null
      if (result.status === 'saved') {
        // Text typed during the save is newer than the draft and stays.
        onType((current) => (current === text ? null : current))
        return true
      }
      setAnswer({ kind: 'refused', message: `Your summary was not saved. ${result.message}` })
      return false
    })
    saving.current = { text, kept }
    return kept
  }
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending || verdict === null || pin === null) return
    setAnswer(NO_ANSWER)
    void write({
      action: 'submit-review',
      verdict,
      body: body.trim(),
      comments: props.sent.map(submittedComment),
      expectedHeadCommit: pin,
    }).then((result) => {
      const next = answerOf(result, pin)
      if (next === null) {
        onType(null)
        actions.onSubmitted()
        return
      }
      setAnswer(next)
    })
  }
  const note = outdatedNote(props.outdated)
  return (
    <form
      onSubmit={submit}
      aria-label="Submit review"
      className="space-y-2 border-t border-border px-3 py-3"
    >
      <Textarea
        // The form replaces the bar's Submit review, so focus moves into it as it opens.
        ref={focusOnMount}
        aria-label="Review summary"
        value={body}
        rows={BODY_ROWS}
        placeholder="Leave a summary (optional)"
        onChange={(event) => onType(event.target.value)}
        onBlur={() => void keepBody()}
      />
      <VerdictChoice
        verdicts={verdicts}
        verdict={verdict}
        pending={pending}
        words={words}
        onSelect={setChosen}
      />
      {note === null ? null : <p className="text-xs text-text-tertiary">{note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            void keepBody().then((kept) => {
              if (kept) actions.onClose()
            })
          }}
        >
          Cancel
        </Button>
        <Button
          variant="unstyled"
          type="submit"
          aria-disabled={pending || pin === null}
          className={FILLED_BUTTON}
          leftIcon={pending ? <Spinner size="sm" /> : undefined}
        >
          {pending ? 'Submitting…' : 'Submit review'}
        </Button>
        <FormAnswer
          answer={answer.kind === 'head-moved' && answer.pin !== pin ? NO_ANSWER : answer}
          words={words}
          onLoadNewCommits={actions.onLoadNewCommits}
        />
      </div>
    </form>
  )
}

function FormAnswer({
  answer,
  words,
  onLoadNewCommits,
}: {
  readonly answer: Answer
  readonly words: CodeTabWords
  readonly onLoadNewCommits: () => void
}) {
  if (answer.kind === 'none') return null
  if (answer.kind === 'refused') {
    return (
      <p role="alert" className="min-w-0 flex-1 text-xs text-error-text">
        {answer.message}
      </p>
    )
  }
  return (
    <div role="alert" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <p className="text-xs text-text-secondary">
        This {words.noun} has new commits, so the review was not sent. Your comments and summary are
        kept.
      </p>
      <Button variant="secondary" onClick={onLoadNewCommits}>
        Load new commits
      </Button>
    </div>
  )
}

import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { useRef } from 'react'
import { DOCKED_CARD_TITLE_ATTRIBUTE, useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { cn } from '@/shared/lib/cn'
import { DockedCardHeader, useDockedCardLayout } from '@/shared/ui/DockedCardActions'
import { useHeldAnswer } from '../hooks/useHeldAnswer'
import {
  type SubmitInteractionResponse,
  useResponseSubmission,
} from '../hooks/useResponseSubmission'
import { agentLoopInteractionMessage } from '../lib/agent-loop-interaction-view'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'
import { AgentInteractionControls } from './AgentInteractionControls'
import { useChatDisplayText } from './ChatDisplayPathContext'
import { FoldedRequestLine, REQUEST_FOLD_LABELS, useFoldedRequestInView } from './FoldedRequestLine'

/**
 * What is asked, whole and wrapping. Where the dock does not scroll the text scrolls on its own
 * past 10rem, so a long question never pushes the composer down; in a small chat it scrolls with
 * the card, between its pinned heading and decisions.
 */
function QuestionText({
  titleId,
  title,
  message,
  scrolls,
}: {
  readonly titleId: string
  readonly title: string
  readonly message: string
  readonly scrolls: boolean
}) {
  return (
    <div className={cn('min-w-0 text-xs wrap-anywhere', scrolls && 'max-h-40 overflow-y-auto')}>
      <p
        {...{ [DOCKED_CARD_TITLE_ATTRIBUTE]: '' }}
        className="font-medium whitespace-pre-line text-text-primary"
        id={titleId}
        tabIndex={-1}
      >
        {title}
      </p>
      {message ? <p className="mt-0.5 whitespace-pre-line text-text-muted">{message}</p> : null}
    </div>
  )
}

/** A question addressed to the user: select, input, editor, or a non-authorization confirm. */
export function AgentQuestionRibbon({
  interaction,
  queuedCount,
  onRespond,
}: {
  readonly interaction: AgentLoopInteraction
  readonly queuedCount: number
  readonly onRespond: SubmitInteractionResponse
}) {
  const { busy, error, submit } = useResponseSubmission(interaction, onRespond)
  // Held here, as Hide swaps the card, field and all, for its line.
  const answer = useHeldAnswer()
  const sectionRef = useRef<HTMLElement>(null)
  // A question arrives opened at every size, as a request does.
  const fold = useDockedCardFold(sectionRef, null, 'request', true)
  const displayMessage = useChatDisplayText(agentLoopInteractionMessage(interaction) ?? '')
  const displayTitle = useChatDisplayText(
    'title' in interaction ? interaction.title : 'Waiting for your answer',
  )
  const layout = useDockedCardLayout(fold, REQUEST_FOLD_LABELS.question)
  // At its top in any chat whose dock scrolls: in a roomy chat too, where the dock scrolls once the
  // transcript is down to its 4.5rem, it showed its choices under a cut heading.
  useDockedCardTopInView(sectionRef, !fold.folded, interaction.interactionId)
  useFoldedRequestInView(sectionRef, fold.folded, interaction.interactionId)
  const displayError = useChatDisplayText(error ?? '')
  const titleId = `question-${interaction.interactionId}`

  if (fold.folded) {
    return (
      <FoldedRequestLine
        ref={sectionRef}
        interaction={interaction}
        onExpand={fold.open}
        requester={null}
      />
    )
  }
  return (
    <section
      ref={sectionRef}
      aria-labelledby={titleId}
      // A column in a small chat: the heading first and the buttons last, both pinned while the
      // question and its field scroll between them (`InteractionControlsLayout`).
      className={cn(
        'border-b border-border/60 px-4',
        layout.pinned && 'flex flex-col',
        layout.toggle === null ? 'pb-2.5' : 'pb-1',
      )}
      data-question-ribbon="true"
      data-request-ribbon="true"
      onFocus={layout.onFocus}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        restoreFocusBeforeRequest()
      }}
    >
      <DockedCardHeader
        className="-mx-4 flex items-center gap-2 px-4 pt-2.5 pb-0.5 chat-short:pt-1.5"
        layout={layout}
      >
        <span className="text-xs font-semibold tracking-widest text-accent uppercase">
          Waiting for you
        </span>
        {queuedCount > 0 ? (
          <span className="text-xs text-text-muted tabular-nums">1/{queuedCount + 1}</span>
        ) : null}
      </DockedCardHeader>
      <QuestionText
        message={displayMessage}
        scrolls={!layout.pinned}
        title={displayTitle}
        titleId={titleId}
      />

      <AgentInteractionControls
        answer={answer}
        busy={busy}
        interaction={interaction}
        layout={layout}
        submit={submit}
      />

      {displayError ? (
        <p className="mt-2 text-xs leading-5 text-error wrap-anywhere" role="alert">
          {displayError}
        </p>
      ) : null}
    </section>
  )
}

/**
 * The usage-limit pause card (ADR 0092), a lazy chunk the chat loads only when a pause happens. Its
 * files import no code the chat surface loads; they take it from `USAGE_LIMIT_PAUSE_HOST`
 * (`renderer-usage-limit-pause-chunk-imports.unit.test.ts`).
 */
import { usageLimitNotice } from '@shared/utils/desktop-notification-copy'
import { useRef, useState } from 'react'
import type { SubmitInteractionResponse } from '../hooks/useResponseSubmission'
import { pausesOnSameLimit } from '../lib/usage-limit-pause-answers'
import type { UsageLimitPauseRequest } from '../lib/usage-limit-pause-model'
import { AllPausesActions } from './UsageLimitPauseAllActions'
import { host, UsageLimitPauseRow } from './UsageLimitPauseRows'

export { installUsageLimitPauseHost } from './UsageLimitPauseRows'

/**
 * A Run a provider's usage limit or exhausted credits paused (ADR 0092), docked above the composer
 * like every other request. It is the provider's one grouped notice: this Session's row first, then
 * every other Session the same limit paused, each with its own empty picker and answered on its own.
 * Nothing is preselected or suggested, and no pick applies to more than one Session.
 */
export function UsageLimitPauseRibbon({
  interaction,
  onRespond,
}: {
  readonly interaction: UsageLimitPauseRequest
  readonly onRespond: SubmitInteractionResponse
}) {
  const sessionsById = host.useAgentLoopEventStore((state) => state.sessionsById)
  const rows = pausesOnSameLimit({ current: interaction, interactionsBySession: sessionsById })
  const sessions = new Set(rows.map((row) => row.sessionId)).size
  const { usageLimit } = interaction
  const notice = usageLimitNotice({
    limit: usageLimit.limit,
    providerName: usageLimit.providerName,
    ...(usageLimit.resetsAt === undefined ? {} : { resetsAt: usageLimit.resetsAt }),
    waitingSessions: sessions,
    now: interaction.createdAt,
  })
  const title = host.useChatDisplayText(notice.text)
  const providerMessage = host.useChatDisplayText(usageLimit.providerMessage ?? '')
  const sectionRef = useRef<HTMLElement>(null)
  // The requests an answer for all is answering; a request that comes back is a new one (#735).
  const [answering, setAnswering] = useState<ReadonlySet<string>>(() => new Set())
  const fold = host.useDockedCardFold(sectionRef, null, 'request', true)
  const layout = host.useDockedCardLayout(fold, host.questionFoldLabel)
  host.useDockedCardTopInView(sectionRef, !fold.folded, interaction.interactionId)
  host.useFoldedRequestInView(sectionRef, fold.folded, interaction.interactionId)
  const titleId = `usage-limit-${interaction.interactionId}`
  const { cn, DockedCardActions, DockedCardHeader, FoldedRequestLine } = host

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
      className={cn(
        'border-b border-border/60 px-4',
        layout.pinned && 'flex flex-col',
        layout.toggle === null ? 'pb-2.5' : 'pb-1',
      )}
      data-request-ribbon="true"
      data-usage-limit-ribbon="true"
      onFocus={layout.onFocus}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        host.restoreFocusBeforeRequest()
      }}
    >
      <DockedCardHeader className="-mx-4 px-4 pt-2.5 pb-0.5 chat-short:pt-1.5" layout={layout}>
        <span className="text-xs font-semibold tracking-widest text-accent uppercase">
          Waiting for you
        </span>
      </DockedCardHeader>
      <p
        {...{ [host.dockedCardTitleAttribute]: '' }}
        className="text-xs font-medium text-text-primary wrap-anywhere"
        id={titleId}
        tabIndex={-1}
      >
        {title}
      </p>
      {providerMessage ? (
        <p className="mt-0.5 text-xs whitespace-pre-line text-text-muted wrap-anywhere">
          {providerMessage}
        </p>
      ) : null}
      <ul aria-label="Sessions waiting on this limit" className="mt-1">
        {rows.map((row) => (
          <UsageLimitPauseRow
            answeringAll={answering.has(row.interactionId)}
            current={row.interactionId === interaction.interactionId}
            interaction={row}
            key={row.interactionId}
            onRespond={onRespond}
          />
        ))}
      </ul>
      {rows.length > 1 || layout.toggle !== null ? (
        <DockedCardActions
          className={cn('gap-2 whitespace-nowrap', layout.pinned && 'order-last mt-1')}
          layout={layout}
        >
          {rows.length > 1 ? (
            <AllPausesActions
              answering={answering}
              onRespond={onRespond}
              rows={rows}
              setAnswering={setAnswering}
            />
          ) : null}
        </DockedCardActions>
      ) : null}
    </section>
  )
}

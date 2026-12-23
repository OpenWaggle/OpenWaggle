import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import { LockKeyhole } from 'lucide-react'
import { DOCKED_CARD_TITLE_ATTRIBUTE } from '@/shared/hooks/useDockedCardFold'
import { useRoomToPinQuestion } from '@/shared/hooks/useRoomToPinQuestion'
import { cn } from '@/shared/lib/cn'
import { DockedCardHeader, type DockedCardLayout } from '@/shared/ui/DockedCardActions'
import { ribbonTargetLine } from '../lib/agent-authorization-ribbon-model'
import { useChatDisplayText } from './ChatDisplayPathContext'

/** What the card is: the kind of request, the tool that asks, and its place among the waiting ones. */
export function RibbonKind({
  requester,
  queuedCount,
  lock = false,
}: {
  readonly requester: string
  readonly queuedCount: number
  /** The lock leads the line: where the tool's name wraps, it stays with the kind. */
  readonly lock?: boolean
}) {
  return (
    // Pinned (with the lock), one line that the tool's name gives way on: a second line would
    // leave a short dock no room between the heading and the decisions.
    <div className={cn('flex items-center gap-2', lock ? 'min-w-0' : 'flex-wrap')}>
      {lock ? <LockKeyhole className="size-3.5 shrink-0 text-accent" /> : null}
      <span className="shrink-0 text-xs font-semibold tracking-widest text-accent uppercase">
        Needs decision
      </span>
      <span
        className="min-w-0 truncate rounded bg-bg-tertiary px-1.5 py-0.5 font-mono text-xs text-text-tertiary"
        title={requester}
      >
        {requester}
      </span>
      {queuedCount > 0 ? (
        <span className="text-xs text-text-muted tabular-nums">1/{queuedCount + 1}</span>
      ) : null}
    </div>
  )
}

/** What the request is: its kind and tool, the question, and what it is for. */
export function RibbonIdentity({
  interaction,
  scopeKey,
  queuedCount,
  layout,
}: {
  readonly interaction: AgentLoopConfirmInteraction
  readonly scopeKey: AgentAuthorizationScopeKey
  readonly queuedCount: number
  readonly layout: DockedCardLayout
}) {
  const requester = useChatDisplayText(scopeKey.requester)
  const title = useChatDisplayText(interaction.title)
  const targetLine = useChatDisplayText(ribbonTargetLine(scopeKey))
  const target = <p className="mt-0.5 text-xs break-words text-text-muted">{targetLine}</p>
  const titleProps = {
    [DOCKED_CARD_TITLE_ATTRIBUTE]: '',
    id: `authorization-${interaction.interactionId}`,
    tabIndex: -1,
  }
  const { pin: pinQuestion, questionRef } = useRoomToPinQuestion(layout.pinned)
  if (layout.pinned) {
    // A column of the card's own: the kind pinned at the dock's top, and the question with it where
    // the body keeps Details whole, three lines at most; then what the request is for, scrolling
    // under them.
    const question = (
      <p
        {...titleProps}
        ref={questionRef}
        className={cn(
          'text-xs font-medium text-text-primary wrap-anywhere',
          pinQuestion && 'line-clamp-3',
        )}
        title={pinQuestion ? title : undefined}
      >
        {title}
      </p>
    )
    return (
      <>
        <DockedCardHeader className="-mx-4 px-4 pt-2.5 pb-0.5 chat-short:pt-1.5" layout={layout}>
          <RibbonKind lock queuedCount={queuedCount} requester={requester} />
          {pinQuestion ? question : null}
        </DockedCardHeader>
        {pinQuestion ? null : question}
        {target}
      </>
    )
  }
  return (
    // At least 16rem, so where the row is narrow the decisions wrap under it rather than squeeze
    // what is asked into a column (beside a docked Session Summary).
    <div className="flex min-w-64 flex-1 items-center gap-2">
      <LockKeyhole className="size-3.5 shrink-0 text-accent" />
      <div className="min-w-0">
        <RibbonKind queuedCount={queuedCount} requester={requester} />
        {/* Both wrap: what the person approves is read in full, never cut. */}
        <p {...titleProps} className="mt-0.5 text-xs font-medium break-words text-text-primary">
          {title}
        </p>
        {target}
      </div>
    </div>
  )
}

import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import { type Ref, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DockedCardActions, type DockedCardLayout } from '@/shared/ui/DockedCardActions'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'
import { AllowScopeMenu } from './AllowScopeMenu'
import { RibbonDetails } from './AuthorizationRibbonDetails'
import { RibbonIdentity } from './AuthorizationRibbonIdentity'
import { useChatDisplayText } from './ChatDisplayPathContext'

type AuthorizationRequest = AgentLoopConfirmInteraction & {
  readonly scopeKey: AgentAuthorizationScopeKey
}

/** The request's answer in flight, from `useResponseSubmission`. */
export interface RibbonResponse {
  readonly busy: boolean
  readonly error: string | null
  readonly submit: (response: AgentLoopInteractionResponse) => void
}

/** The three decisions: never one stray click from a standing grant (`AllowScopeMenu`). */
function RibbonDecisions({
  interaction,
  projectName,
  response,
  layout,
}: {
  readonly interaction: AuthorizationRequest
  readonly projectName: string | null
  readonly response: RibbonResponse
  readonly layout: DockedCardLayout
}) {
  const { busy, submit } = response
  return (
    // Wraps when it cannot fit; a coarse pointer leaves room between rows for touch-sized hit areas.
    // Pinned, the row spans the card so its ground covers what scrolls under it. The decisions go to
    // the right as in any narrow chat, or start the row when the fold toggle ends it.
    <DockedCardActions
      className={cn(
        'gap-2 pointer-coarse:gap-x-3 pointer-coarse:gap-y-4',
        // A margin, not padding: Details' hit area above may reach into it, not under the row.
        layout.pinned && 'mt-2 pointer-coarse:mt-4',
        layout.pinned && layout.toggle === null && 'justify-end',
      )}
      layout={layout}
    >
      <Button
        disabled={busy}
        onClick={() => submit({ kind: 'confirm', accepted: false })}
        size="xs"
        variant="ghost"
      >
        Continue without
      </Button>
      <AllowScopeMenu
        busy={busy}
        projectName={projectName}
        scopeKey={interaction.scopeKey}
        submit={submit}
      />
      <Button
        disabled={busy}
        onClick={() => submit({ kind: 'confirm', accepted: true })}
        size="xs"
        variant="accent"
      >
        Allow once
      </Button>
    </DockedCardActions>
  )
}

/**
 * The decision row for an authorization request.
 *
 * One compact row rather than a card, which is prototype B3, chosen from a screenshot. It is added
 * above the composer and changes nothing about it: the draft, the caret, the placeholder, the
 * enabled state and the Enter key all survive its arrival, so a sentence in progress can be
 * finished and sent either before or after deciding.
 *
 * `Allow…` holds the scopes rather than putting them in the button row, so a standing approval is
 * never one stray click away and always states what it covers.
 *
 * In a small chat its decisions come last and stay pinned at the dock's bottom, above the folded
 * queue's line where that pins too, while the identity and Details scroll above them: the card is a column, and the identity's row lets its children
 * into it (`contents`). Details and an error come before the decisions there, in the page as on
 * screen, so Tab reaches them in the order they show; elsewhere they follow the row, as before. The
 * decisions keep their place in the page at every size, so a chat that turns small does not close
 * the Allow choices; Details' state is held here, so it stays open when it moves.
 */
export function AgentAuthorizationRibbon({
  ref,
  interaction,
  projectName,
  queuedCount,
  response,
  layout,
}: {
  readonly ref?: Ref<HTMLElement>
  readonly interaction: AuthorizationRequest
  readonly projectName: string | null
  readonly queuedCount: number
  readonly response: RibbonResponse
  readonly layout: DockedCardLayout
}) {
  const displayError = useChatDisplayText(response.error ?? '')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const details = interaction.message ? (
    <RibbonDetails
      message={interaction.message}
      open={detailsOpen}
      onToggle={() => setDetailsOpen((open) => !open)}
    />
  ) : null
  const error = displayError ? (
    <p className="mt-2 text-xs leading-5 text-error wrap-anywhere" role="alert">
      {displayError}
    </p>
  ) : null
  return (
    <section
      ref={ref}
      aria-labelledby={`authorization-${interaction.interactionId}`}
      // No `aria-live` here: this section is mounted together with its content, so a live region on
      // it announces nothing. `PoliteAnnouncer` carries the announcement from a region that is
      // always present.
      // Pinned, the heading carries the card's top padding, so it keeps it while it is pinned.
      className={cn(
        'border-b border-border/60 px-4',
        layout.pinned ? 'flex flex-col' : 'pt-2.5',
        layout.toggle === null ? 'pb-2.5' : 'pb-1',
      )}
      data-authorization-ribbon="true"
      data-request-ribbon="true"
      onFocus={layout.onFocus}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        restoreFocusBeforeRequest()
      }}
    >
      <div
        // `cn` does not merge classes, and `flex` comes after `contents` in the stylesheet, so the
        // two display utilities are never given together.
        className={layout.pinned ? 'contents' : 'flex flex-wrap items-center gap-x-3 gap-y-2'}
      >
        <RibbonIdentity
          interaction={interaction}
          layout={layout}
          queuedCount={queuedCount}
          scopeKey={interaction.scopeKey}
        />
        {layout.pinned ? details : null}
        {layout.pinned ? error : null}
        <RibbonDecisions
          interaction={interaction}
          layout={layout}
          projectName={projectName}
          response={response}
        />
      </div>
      {layout.pinned ? null : details}
      {layout.pinned ? null : error}
    </section>
  )
}

/**
 * The usage-limit pause card (ADR 0092), a lazy chunk the chat loads only when a pause happens. Its
 * files import no code the chat surface loads; they take it from `USAGE_LIMIT_PAUSE_HOST`
 * (`renderer-usage-limit-pause-chunk-imports.unit.test.ts`).
 */
import { usageLimitNotice } from '@shared/utils/desktop-notification-copy'
import { useId, useRef, useState } from 'react'
import type { SubmitInteractionResponse } from '../hooks/useResponseSubmission'
import {
  continueOnModel,
  pausesOnSameLimit,
  STOP_PAUSED_RUN,
  WAIT_FOR_RESET,
} from '../lib/usage-limit-pause-answers'
import type { UsageLimitPauseHost } from '../lib/usage-limit-pause-host'
import type { UsageLimitPauseRequest } from '../lib/usage-limit-pause-model'

/**
 * The shared Select's `xs` look, written out: importing `@/shared/ui/Select` would add a chat-surface
 * module (`cn`) to this chunk.
 */
const PICKER_CLASS =
  'h-6 min-w-36 max-w-80 flex-1 basis-48 rounded-md border border-border bg-bg-secondary px-1.5 text-xs text-text-secondary outline-none transition-[border-color]'

/** The picker's empty first entry: nothing is preselected (ADR 0092). */
const NO_PICK = ''

/**
 * What the chat surface hands the chunk, installed once by its loader before the card renders. It is
 * a module binding, not a prop, so the hooks it carries are the same functions on every render.
 */
let host: UsageLimitPauseHost

export function installUsageLimitPauseHost(chatSurface: UsageLimitPauseHost) {
  host = chatSurface
}

/** A model's name from the catalog, or its reference when the catalog lacks it. */
function useModelName() {
  const providerModels = host.useProviderStore((state) => state.providerModels)
  return (modelRef: string) => {
    for (const group of providerModels) {
      const found = group.models.find((model) => model.id === modelRef)
      if (found) return `${found.name} · ${group.displayName}`
    }
    return modelRef
  }
}

function OtherSessionLabel({ sessionId }: { readonly sessionId: string }) {
  const storedTitle = host.useSessionStore((state) => {
    const summary =
      state.sessions.find((session) => session.id === sessionId) ??
      state.hiveSessions.find((session) => session.id === sessionId)
    return summary?.title.trim() || 'Untitled session'
  })
  const title = host.useChatDisplayText(storedTitle)
  const navigate = host.useNavigate()
  return (
    <host.Button
      className="min-w-0 max-w-full justify-self-start truncate"
      onClick={() => {
        void navigate({ to: '/sessions/$sessionId', params: { sessionId } })
      }}
      size="xs"
      title={`Open ${title}`}
      variant="link"
    >
      {title}
    </host.Button>
  )
}

/**
 * One waiting Session: its own empty picker and Continue, which stays disabled until a pick, and
 * its own Wait for reset (only when the provider named a reset time) and Stop. The picker takes the
 * room left; the buttons stay together and wrap below it as one in a narrow transcript.
 */
function UsageLimitPauseRow({
  interaction,
  current,
  onRespond,
}: {
  readonly interaction: UsageLimitPauseRequest
  readonly current: boolean
  readonly onRespond: SubmitInteractionResponse
}) {
  const { busy, error, submit } = host.useResponseSubmission(interaction, onRespond)
  const [pick, setPick] = useState(NO_PICK)
  const modelName = useModelName()
  const pickerId = useId()
  const displayError = host.useChatDisplayText(error ?? '')
  const { choices } = interaction.usageLimit
  const { Button } = host
  return (
    <li
      className="grid gap-1 border-t border-border/40 py-1.5 first:border-t-0"
      data-usage-limit-row={interaction.sessionId}
    >
      {current ? (
        <span className="text-xs text-text-secondary">This Session</span>
      ) : (
        <OtherSessionLabel sessionId={interaction.sessionId} />
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="sr-only" htmlFor={pickerId}>
          Model to continue on
        </label>
        <select
          className={PICKER_CLASS}
          disabled={busy || choices.length === 0}
          id={pickerId}
          onChange={(event) => setPick(event.currentTarget.value)}
          value={pick}
        >
          <option value={NO_PICK}>
            {choices.length === 0 ? 'No other model available' : 'Pick a model…'}
          </option>
          {choices.map((model) => (
            <option key={model} value={model}>
              {modelName(model)}
            </option>
          ))}
        </select>
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          <Button
            disabled={busy || pick === NO_PICK}
            onClick={() => submit(continueOnModel(pick))}
            size="xs"
            variant="primary"
          >
            Continue
          </Button>
          {interaction.usageLimit.resetsAt === undefined ? null : (
            <Button
              disabled={busy}
              onClick={() => submit(WAIT_FOR_RESET)}
              size="xs"
              variant="ghost"
            >
              Wait for reset
            </Button>
          )}
          <Button disabled={busy} onClick={() => submit(STOP_PAUSED_RUN)} size="xs" variant="ghost">
            Stop
          </Button>
        </div>
      </div>
      {displayError ? (
        <p className="text-xs leading-5 text-error wrap-anywhere" role="alert">
          {displayError}
        </p>
      ) : null}
    </li>
  )
}

/** Wait for reset and Stop for every Session on this limit; there is no shared model pick. */
function AllPausesActions({
  rows,
  onRespond,
}: {
  readonly rows: readonly UsageLimitPauseRequest[]
  readonly onRespond: SubmitInteractionResponse
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canWait = rows.every((row) => row.usageLimit.resetsAt !== undefined)
  const { Button } = host
  function answerAll(response: typeof WAIT_FOR_RESET | typeof STOP_PAUSED_RUN) {
    setBusy(true)
    setError(null)
    Promise.allSettled(rows.map((row) => onRespond(row, response)))
      .then((results) => {
        const failed = results.find((result) => result.status === 'rejected')
        if (failed?.status === 'rejected') {
          setError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason))
        }
        setBusy(false)
        host.restoreFocusBeforeRequest()
      })
      .catch(() => setBusy(false))
  }
  return (
    <>
      {canWait ? (
        <Button disabled={busy} onClick={() => answerAll(WAIT_FOR_RESET)} size="xs" variant="ghost">
          Wait for reset for all
        </Button>
      ) : null}
      <Button disabled={busy} onClick={() => answerAll(STOP_PAUSED_RUN)} size="xs" variant="ghost">
        Stop all
      </Button>
      {error ? (
        <p className="basis-full text-xs leading-5 text-error wrap-anywhere" role="alert">
          {error}
        </p>
      ) : null}
    </>
  )
}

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
          {rows.length > 1 ? <AllPausesActions onRespond={onRespond} rows={rows} /> : null}
        </DockedCardActions>
      ) : null}
    </section>
  )
}

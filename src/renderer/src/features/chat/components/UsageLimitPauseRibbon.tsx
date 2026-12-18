import { usageLimitNotice } from '@shared/domain/usage-limit-pause'
import { useNavigate } from '@tanstack/react-router'
import { useId, useRef, useState } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { DOCKED_CARD_TITLE_ATTRIBUTE, useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  DockedCardActions,
  DockedCardHeader,
  useDockedCardLayout,
} from '@/shared/ui/DockedCardActions'
import { Select } from '@/shared/ui/Select'
import {
  type SubmitInteractionResponse,
  useResponseSubmission,
} from '../hooks/useResponseSubmission'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'
import {
  continueOnModel,
  pausesOnSameLimit,
  STOP_PAUSED_RUN,
  type UsageLimitPauseRequest,
  WAIT_FOR_RESET,
} from '../lib/usage-limit-pause-model'
import { useAgentLoopEventStore } from '../state/agent-loop-event-store'
import { useChatDisplayText } from './ChatDisplayPathContext'
import { FoldedRequestLine, REQUEST_FOLD_LABELS, useFoldedRequestInView } from './FoldedRequestLine'

/** The picker's empty first entry: nothing is preselected (ADR 0091). */
const NO_PICK = ''

/** A model's name from the catalog, or its reference when the catalog lacks it. */
function useModelName() {
  const providerModels = useProviderStore((state) => state.providerModels)
  return (modelRef: string) => {
    for (const group of providerModels) {
      const found = group.models.find((model) => model.id === modelRef)
      if (found) return `${found.name} · ${group.displayName}`
    }
    return modelRef
  }
}

function useSessionTitle(sessionId: string) {
  return useSessionStore((state) => {
    const summary =
      state.sessions.find((session) => session.id === sessionId) ??
      state.hiveSessions.find((session) => session.id === sessionId)
    return summary?.title.trim() || 'Untitled session'
  })
}

function OtherSessionLabel({ sessionId }: { readonly sessionId: string }) {
  const title = useChatDisplayText(useSessionTitle(sessionId))
  const navigate = useNavigate()
  return (
    <Button
      className="min-w-0 max-w-56 truncate"
      onClick={() => {
        void navigate({ to: '/sessions/$sessionId', params: { sessionId } })
      }}
      size="xs"
      title={`Open ${title}`}
      variant="link"
    >
      {title}
    </Button>
  )
}

/**
 * One waiting Session: its own empty picker and Continue, which stays disabled until a pick, and
 * its own Wait for reset (only when the provider named a reset time) and Stop.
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
  const { busy, error, submit } = useResponseSubmission(interaction, onRespond)
  const [pick, setPick] = useState(NO_PICK)
  const modelName = useModelName()
  const pickerId = useId()
  const displayError = useChatDisplayText(error ?? '')
  const { choices } = interaction.usageLimit
  return (
    <li
      className="flex flex-wrap items-center gap-2 py-1"
      data-usage-limit-row={interaction.sessionId}
    >
      {current ? (
        <span className="text-xs text-text-secondary">This Session</span>
      ) : (
        <OtherSessionLabel sessionId={interaction.sessionId} />
      )}
      <label className="sr-only" htmlFor={pickerId}>
        Model to continue on
      </label>
      <Select
        className="max-w-64 min-w-40"
        disabled={busy || choices.length === 0}
        id={pickerId}
        onChange={(event) => setPick(event.currentTarget.value)}
        selectSize="xs"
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
      </Select>
      <Button
        disabled={busy || pick === NO_PICK}
        onClick={() => submit(continueOnModel(pick))}
        size="xs"
        variant="primary"
      >
        Continue
      </Button>
      {interaction.usageLimit.resetsAt === undefined ? null : (
        <Button disabled={busy} onClick={() => submit(WAIT_FOR_RESET)} size="xs" variant="ghost">
          Wait for reset
        </Button>
      )}
      <Button disabled={busy} onClick={() => submit(STOP_PAUSED_RUN)} size="xs" variant="ghost">
        Stop
      </Button>
      {displayError ? (
        <p className="basis-full text-xs leading-5 text-error wrap-anywhere" role="alert">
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
        restoreFocusBeforeRequest()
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
 * A Run a provider's usage limit or exhausted credits paused (ADR 0091), docked above the composer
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
  const sessionsById = useAgentLoopEventStore((state) => state.sessionsById)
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
  const title = useChatDisplayText(notice.text)
  const providerMessage = useChatDisplayText(usageLimit.providerMessage ?? '')
  const sectionRef = useRef<HTMLElement>(null)
  const fold = useDockedCardFold(sectionRef, null, 'request', true)
  const layout = useDockedCardLayout(fold, REQUEST_FOLD_LABELS.question)
  useDockedCardTopInView(sectionRef, !fold.folded, interaction.interactionId)
  useFoldedRequestInView(sectionRef, fold.folded, interaction.interactionId)
  const titleId = `usage-limit-${interaction.interactionId}`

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
        restoreFocusBeforeRequest()
      }}
    >
      <DockedCardHeader className="-mx-4 px-4 pt-2.5 pb-0.5 chat-short:pt-1.5" layout={layout}>
        <span className="text-xs font-semibold tracking-widest text-accent uppercase">
          Waiting for you
        </span>
      </DockedCardHeader>
      <p
        {...{ [DOCKED_CARD_TITLE_ATTRIBUTE]: '' }}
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
          className={cn('gap-2', layout.pinned && 'order-last mt-1')}
          layout={layout}
        >
          {rows.length > 1 ? <AllPausesActions onRespond={onRespond} rows={rows} /> : null}
        </DockedCardActions>
      ) : null}
    </section>
  )
}

/**
 * The rows of the usage-limit pause card (ADR 0092), in its lazy chunk: one per waiting Session,
 * and the actions for all of them. Like the card, they import no code the chat surface loads.
 */
import { useId, useState } from 'react'
import type { SubmitInteractionResponse } from '../hooks/useResponseSubmission'
import { continueOnModel, STOP_PAUSED_RUN, WAIT_FOR_RESET } from '../lib/usage-limit-pause-answers'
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
export let host: UsageLimitPauseHost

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
export function UsageLimitPauseRow({
  interaction,
  current,
  answeringAll,
  onRespond,
}: {
  readonly interaction: UsageLimitPauseRequest
  readonly current: boolean
  /** Wait for reset for all or Stop all is answering this row too. */
  readonly answeringAll: boolean
  readonly onRespond: SubmitInteractionResponse
}) {
  const submission = host.useResponseSubmission(interaction, onRespond)
  const { error, submit } = submission
  const busy = submission.busy || answeringAll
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

/**
 * Wait for reset and Stop for every Session on this limit; there is no shared model pick. Like a
 * row, it stays busy after the answers land: the card leaves once the requests are no longer pending.
 */
export function AllPausesActions({
  rows,
  busy,
  setBusy,
  onRespond,
}: {
  readonly rows: readonly UsageLimitPauseRequest[]
  readonly busy: boolean
  readonly setBusy: (busy: boolean) => void
  readonly onRespond: SubmitInteractionResponse
}) {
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
          setBusy(false)
          return
        }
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

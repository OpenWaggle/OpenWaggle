/**
 * The rows of the usage-limit pause card (ADR 0092), in its lazy chunk: one per waiting Session.
 * Like the card, they import no code the chat surface loads.
 */
import type { ThinkingLevel } from '@shared/types/settings'
import { formatUsageLimitReset } from '@shared/utils/desktop-notification-copy'
import { useEffect, useId, useState } from 'react'
import type { SubmitInteractionResponse } from '../hooks/useResponseSubmission'
import {
  continueOnModel,
  STOP_PAUSED_RUN,
  shownResumeAt,
  TRY_AGAIN,
  WAIT_FOR_RESET,
} from '../lib/usage-limit-pause-answers'
import type { UsageLimitPauseHost } from '../lib/usage-limit-pause-host'
import type { UsageLimitPauseRequest } from '../lib/usage-limit-pause-model'

/**
 * The shared Select's `xs` look, written out: importing `@/shared/ui/Select` would add a chat-surface
 * module (`cn`) to this chunk.
 */
const PICKER_CLASS =
  'h-6 rounded-md border border-border bg-bg-secondary px-1.5 text-xs text-text-secondary outline-none transition-[border-color]'

const MODEL_PICKER_CLASS = `${PICKER_CLASS} min-w-36 max-w-80 flex-1 basis-48`
const THINKING_PICKER_CLASS = `${PICKER_CLASS} min-w-24 shrink-0`

const CARD_CLOCK_MS = 15_000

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

function ThinkingLevelSelect({
  id,
  disabled,
  supportedLevels,
  value,
  onChange,
}: {
  readonly id: string
  readonly disabled: boolean
  readonly supportedLevels: readonly ThinkingLevel[] | undefined
  readonly value: ThinkingLevel | undefined
  readonly onChange: (level: ThinkingLevel) => void
}) {
  const hasLevels = supportedLevels !== undefined && supportedLevels.length > 0
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        Thinking level
      </label>
      <select
        className={THINKING_PICKER_CLASS}
        disabled={disabled || !hasLevels || supportedLevels.length <= 1}
        id={id}
        onChange={(event) => {
          const matched = supportedLevels?.find((level) => level === event.currentTarget.value)
          if (matched !== undefined) onChange(matched)
        }}
        value={value ?? NO_PICK}
      >
        {hasLevels ? (
          supportedLevels.map((level) => (
            <option key={level} value={level}>
              {host.THINKING_LEVEL_LABELS[level]}
            </option>
          ))
        ) : (
          <option value={NO_PICK}>Thinking…</option>
        )}
      </select>
    </>
  )
}

function resolvedThinkingLevel(
  supportedLevels: readonly ThinkingLevel[] | undefined,
  picked: ThinkingLevel | undefined,
  sessionLevel: ThinkingLevel,
) {
  if (!supportedLevels || supportedLevels.length === 0) return undefined
  if (picked !== undefined && supportedLevels.includes(picked)) return picked
  return host.clampThinkingLevel(sessionLevel, supportedLevels)
}

/**
 * The time, re-read while a resume may be shown: a card open past the resume's time stops naming
 * it, and "Fri 05:00" becomes "05:00" once it is Friday.
 */
export function useCardClock(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return undefined
    const timer = setInterval(() => setNow(Date.now()), CARD_CLOCK_MS)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

/**
 * One waiting Session: its own empty model picker, a thinking-level picker limited to the chosen
 * model's supported levels, Continue (disabled until a model pick), Try again now (#735) on the same
 * model, Wait for reset (only when the provider named a reset time and no automatic resume is
 * scheduled; that shows "Resumes at 05:00" instead) and Stop.
 */
export function UsageLimitPauseRow({
  interaction,
  current,
  answeringAll,
  onRespond,
}: {
  readonly interaction: UsageLimitPauseRequest
  readonly current: boolean
  /** An answer for all is answering this row too. */
  readonly answeringAll: boolean
  readonly onRespond: SubmitInteractionResponse
}) {
  const submission = host.useResponseSubmission(interaction, onRespond)
  const { error, submit } = submission
  const busy = submission.busy || answeringAll
  const [pick, setPick] = useState(NO_PICK)
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel | undefined>(undefined)
  const modelName = useModelName()
  const pickerId = useId()
  const thinkingPickerId = useId()
  const displayError = host.useChatDisplayText(error ?? '')
  const { choices, choiceThinkingLevels } = interaction.usageLimit
  const sessionThinkingLevel: ThinkingLevel = interaction.usageLimit.thinkingLevel ?? 'medium'
  const supportedLevels = pick === NO_PICK ? undefined : choiceThinkingLevels?.[pick]
  const selectedThinkingLevel = resolvedThinkingLevel(
    supportedLevels,
    thinkingLevel,
    sessionThinkingLevel,
  )
  const resumeOn = host.usePreferencesStore((state) => state.settings.resumeAtUsageLimitReset)
  const now = useCardClock(interaction.usageLimit.resumesAt !== undefined)
  const resumesAt = shownResumeAt(interaction.usageLimit, resumeOn, now)
  const { Button } = host
  function handlePickChange(nextModel: string) {
    setPick(nextModel)
    const nextLevels = nextModel === NO_PICK ? undefined : choiceThinkingLevels?.[nextModel]
    setThinkingLevel(resolvedThinkingLevel(nextLevels, undefined, sessionThinkingLevel))
  }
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
          className={MODEL_PICKER_CLASS}
          disabled={busy || choices.length === 0}
          id={pickerId}
          onChange={(event) => handlePickChange(event.currentTarget.value)}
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
        <ThinkingLevelSelect
          disabled={busy}
          id={thinkingPickerId}
          onChange={setThinkingLevel}
          supportedLevels={supportedLevels}
          value={selectedThinkingLevel}
        />
        <div className="flex flex-wrap items-center gap-1 whitespace-nowrap">
          <Button
            disabled={busy || pick === NO_PICK}
            onClick={() => submit(continueOnModel(pick, selectedThinkingLevel))}
            size="xs"
            variant="primary"
          >
            Continue
          </Button>
          <Button disabled={busy} onClick={() => submit(TRY_AGAIN)} size="xs" variant="ghost">
            Try again now
          </Button>
          {interaction.usageLimit.resetsAt === undefined || resumesAt !== undefined ? null : (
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
      {resumesAt === undefined ? null : (
        <p className="text-xs text-text-tertiary">
          Resumes at {formatUsageLimitReset(resumesAt, now)}
        </p>
      )}
      {displayError ? (
        <p className="text-xs leading-5 text-error wrap-anywhere" role="alert">
          {displayError}
        </p>
      ) : null}
    </li>
  )
}

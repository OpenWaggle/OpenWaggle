/**
 * The usage-limit pause card's answers for every waiting Session at once (ADR 0092), in its lazy
 * chunk. Like the card, they import no code the chat surface loads.
 */
import { useState } from 'react'
import type { SubmitInteractionResponse } from '../hooks/useResponseSubmission'
import {
  STOP_PAUSED_RUN,
  shownResumeAt,
  TRY_AGAIN,
  WAIT_FOR_RESET,
} from '../lib/usage-limit-pause-answers'
import type { UsageLimitPauseRequest } from '../lib/usage-limit-pause-model'
import { host, useCardClock } from './UsageLimitPauseRows'

/**
 * Try again, Wait for reset and Stop for every Session on this limit; there is no shared model pick.
 * Like a row, the rows it answered stay busy after the answers land: the card leaves once those
 * requests are no longer pending. It marks the requests it answered, never the card, so a pause
 * that comes back for the same Session (a new request) is not left disabled (#735).
 */
export function AllPausesActions({
  rows,
  answering,
  setAnswering,
  onRespond,
}: {
  readonly rows: readonly UsageLimitPauseRequest[]
  /** The requests an answer for all is answering. */
  readonly answering: ReadonlySet<string>
  readonly setAnswering: (interactionIds: ReadonlySet<string>) => void
  readonly onRespond: SubmitInteractionResponse
}) {
  const [error, setError] = useState<string | null>(null)
  const busy = rows.some((row) => answering.has(row.interactionId))
  const resumeOn = host.usePreferencesStore((state) => state.settings.resumeAtUsageLimitReset)
  const now = useCardClock(rows.some((row) => row.usageLimit.resumesAt !== undefined))
  // Rows that all resume by themselves have nothing left to wait for, as each row's own actions say.
  const canWait =
    rows.every((row) => row.usageLimit.resetsAt !== undefined) &&
    rows.some((row) => shownResumeAt(row.usageLimit, resumeOn, now) === undefined)
  const { Button } = host
  function answerAll(response: typeof TRY_AGAIN | typeof WAIT_FOR_RESET | typeof STOP_PAUSED_RUN) {
    setAnswering(new Set(rows.map((row) => row.interactionId)))
    setError(null)
    Promise.allSettled(rows.map((row) => onRespond(row, response)))
      .then((results) => {
        const failed = results.find((result) => result.status === 'rejected')
        if (failed?.status === 'rejected') {
          setError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason))
          setAnswering(new Set())
          return
        }
        host.restoreFocusBeforeRequest()
      })
      .catch(() => setAnswering(new Set()))
  }
  return (
    <>
      <Button disabled={busy} onClick={() => answerAll(TRY_AGAIN)} size="xs" variant="ghost">
        Try again for all
      </Button>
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

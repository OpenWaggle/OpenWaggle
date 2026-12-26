/**
 * The automatic resume of a usage-limit pause (#735, ADR 0092 amendment): when it is due, how the
 * Host waits for it on the wall clock, and how it settles the pause with the person's standing
 * answer, Wait for reset, if "Resume runs when a usage limit resets" is on at that time.
 */
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { SettingsService } from '../services/settings-service'
import { settleAgentLoopInteractionByHost } from './agent-loop-interaction-broker'
import type { PausedLimit, UsageLimitPauseInput } from './usage-limit-pause-request'

const logger = createLogger('usage-limit-pause')

/**
 * How often a wait checks the wall clock. A timer counts only time the machine is awake (macOS
 * stops the clock it runs on during system sleep), so a wait of hours set before the laptop slept
 * would end hours after its time; checking the wall clock this often ends it soon after wake.
 */
export const WALL_CLOCK_CHECK_MS = 15_000

/** At least this long between two automatic resumes of one Run. */
export const AUTOMATIC_RESUME_MIN_INTERVAL_MS = 60_000

/**
 * Waits until the wall clock reaches `at`, or `signal` aborts (then at once). Resolves true when the
 * time came, false when the signal aborted first. Never longer than a check past `at`, system
 * sleep included.
 */
export function sleepUntil(at: number, signal: AbortSignal, now: () => number = Date.now) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer)
      resolve(false)
    }
    const check = () => {
      const remaining = at - now()
      if (remaining <= 0) {
        signal.removeEventListener('abort', onAbort)
        resolve(true)
        return
      }
      timer = setTimeout(check, Math.min(remaining, WALL_CLOCK_CHECK_MS))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    check()
  })
}

/** A wait of `ms` on the wall clock that a stopped Run ends early (`sleepUntil`). */
export function sleepUnlessAborted(ms: number, signal: AbortSignal) {
  return sleepUntil(Date.now() + Math.max(0, ms), signal)
}

/**
 * When the Host would settle a pause itself with Wait for reset, whatever the person's switch says
 * now: the switch is read when that time comes. Only a provider usage limit, never credits, and
 * only with a reset still ahead; a reset past or unknown waits for the person. Never sooner than a
 * minute after the Run's previous automatic resume, so a provider that keeps naming a reset a few
 * seconds away cannot drive a tight loop.
 */
export function automaticResumeAt(input: {
  readonly paused: PausedLimit
  readonly now: number
  readonly previousAutomaticResumeAt: number | undefined
}) {
  const { limit, resetsAt } = input.paused
  if (limit !== 'usage-limit-reached' || resetsAt === undefined || resetsAt <= input.now) {
    return undefined
  }
  const previous = input.previousAutomaticResumeAt
  return previous === undefined
    ? resetsAt
    : Math.max(resetsAt, previous + AUTOMATIC_RESUME_MIN_INTERVAL_MS)
}

/** The person's standing answer, which the Host gives at the reset. */
const AUTOMATIC_RESUME = {
  kind: 'confirm',
  accepted: true,
  usageLimit: { choice: 'wait-for-reset' },
} as const

/**
 * One Run's automatic resumes: when the next is due, and the wait that gives the standing answer.
 * The Run's previous automatic resume is remembered for the minute between two.
 */
export function createAutomaticResumes(
  input: UsageLimitPauseInput,
  run: <A, E>(effect: Effect.Effect<A, E, SettingsService>) => Promise<A>,
) {
  const now = input.now ?? Date.now
  const waitUntil =
    input.sleepUntil ?? ((at: number, signal: AbortSignal) => sleepUntil(at, signal, now))
  let previousAutomaticResumeAt: number | undefined

  /** The person's switch, read when it matters; unreadable settings count as off. */
  function switchedOn() {
    return run(
      Effect.gen(function* () {
        const settings = yield* (yield* SettingsService).get()
        return settings.resumeAtUsageLimitReset
      }),
    ).catch(() => false)
  }

  /**
   * At `resumesAt`, on the wall clock, settles the pause with Wait for reset if the switch is on
   * then. The person may answer first, or the Run may stop: `until` ends the wait at once.
   *
   * Returns whether the Run's deadline for answers leaves the pause open: while this wait has not
   * decided yet and the switch is on. It asks the wait, not the clock: after system sleep the
   * deadline's timer can run before the wait notices that the reset passed.
   */
  function arm(interactionId: string, resumesAt: number, until: AbortSignal) {
    let undecided = true
    void waitUntil(resumesAt, until)
      .then(async (due) => {
        const resumes = due && (await switchedOn())
        undecided = false
        if (!resumes || until.aborted) return
        const settled = settleAgentLoopInteractionByHost({
          sessionId: input.sessionId,
          runId: input.runId,
          interactionId,
          response: AUTOMATIC_RESUME,
        })
        if (settled) previousAutomaticResumeAt = now()
      })
      .catch((error: unknown) => {
        undecided = false
        logger.warn('A usage-limit pause could not resume by itself', {
          sessionId: input.sessionId,
          runId: input.runId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    return async () => undecided && (await switchedOn())
  }

  return {
    /** When this pause resumes by itself, if it may. */
    resumesAt: (paused: PausedLimit) =>
      automaticResumeAt({ paused, now: now(), previousAutomaticResumeAt }),
    arm,
  }
}

/**
 * The rows and answers of the usage-limit pause card (ADR 0092). Part of the card's lazy chunk: it
 * imports no code the chat surface loads (`renderer-usage-limit-pause-chunk-imports.unit.test.ts`).
 */
import type {
  AgentLoopConfirmResponse,
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { SessionId } from '@shared/types/brand'
import type { ThinkingLevel } from '@shared/types/settings'
import type { UsageLimitPauseRequest } from './usage-limit-pause-model'

/**
 * Every Run the same provider's limit paused, the Session on screen first and the others in the
 * order they paused: the rows of the one grouped notice (ADR 0092).
 */
export function pausesOnSameLimit(input: {
  readonly current: UsageLimitPauseRequest
  readonly interactionsBySession: ReadonlyMap<
    SessionId,
    { readonly interactions: readonly AgentLoopInteraction[] }
  >
}) {
  const others: UsageLimitPauseRequest[] = []
  for (const state of input.interactionsBySession.values()) {
    for (const interaction of state.interactions) {
      if (
        interaction.kind === 'confirm' &&
        interaction.usageLimit !== undefined &&
        interaction.interactionId !== input.current.interactionId &&
        interaction.usageLimit.provider === input.current.usageLimit.provider
      ) {
        others.push({ ...interaction, usageLimit: interaction.usageLimit })
      }
    }
  }
  others.sort((left, right) => left.createdAt - right.createdAt)
  return [input.current, ...others]
}

/** Continue on the model (and optional thinking level) the person picked; no answer without a pick. */
export function continueOnModel(model: string, thinkingLevel?: ThinkingLevel) {
  return {
    kind: 'confirm',
    accepted: true,
    usageLimit: {
      choice: 'continue',
      model,
      ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
    },
  } satisfies AgentLoopConfirmResponse
}

export const WAIT_FOR_RESET = {
  kind: 'confirm',
  accepted: true,
  usageLimit: { choice: 'wait-for-reset' },
} as const satisfies AgentLoopConfirmResponse

/** Try again now (#735): the failed step again, on the same model. */
export const TRY_AGAIN = {
  kind: 'confirm',
  accepted: true,
  usageLimit: { choice: 'try-again' },
} as const satisfies AgentLoopConfirmResponse

export const STOP_PAUSED_RUN = {
  kind: 'confirm',
  accepted: false,
} as const satisfies AgentLoopConfirmResponse

/**
 * When the Host resumes this pause by itself (#735): only while the person's switch is on and the
 * time is still ahead. The Host reads the switch again when the time comes.
 */
export function shownResumeAt(
  pause: AgentLoopUsageLimitPause,
  resumeAtUsageLimitReset: boolean,
  now: number,
) {
  const { resumesAt } = pause
  return resumeAtUsageLimitReset && resumesAt !== undefined && resumesAt > now
    ? resumesAt
    : undefined
}

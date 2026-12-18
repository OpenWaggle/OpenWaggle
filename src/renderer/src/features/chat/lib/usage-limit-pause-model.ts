import type {
  AgentLoopConfirmInteraction,
  AgentLoopConfirmResponse,
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { SessionId } from '@shared/types/brand'

/** A Run a provider's usage limit or exhausted credits paused for the person (ADR 0091). */
export type UsageLimitPauseRequest = AgentLoopConfirmInteraction & {
  readonly usageLimit: AgentLoopUsageLimitPause
}

export function isUsageLimitPauseRequest(
  interaction: AgentLoopInteraction,
): interaction is UsageLimitPauseRequest {
  return interaction.kind === 'confirm' && interaction.usageLimit !== undefined
}

/**
 * Every Run the same provider's limit paused, the Session on screen first and the others in the
 * order they paused: the rows of the one grouped notice (ADR 0091).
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
        isUsageLimitPauseRequest(interaction) &&
        interaction.interactionId !== input.current.interactionId &&
        interaction.usageLimit.provider === input.current.usageLimit.provider
      ) {
        others.push(interaction)
      }
    }
  }
  others.sort((left, right) => left.createdAt - right.createdAt)
  return [input.current, ...others]
}

/** Continue on the model the person picked; there is no answer without a pick. */
export function continueOnModel(model: string) {
  return {
    kind: 'confirm',
    accepted: true,
    usageLimit: { choice: 'continue', model },
  } satisfies AgentLoopConfirmResponse
}

export const WAIT_FOR_RESET = {
  kind: 'confirm',
  accepted: true,
  usageLimit: { choice: 'wait-for-reset' },
} as const satisfies AgentLoopConfirmResponse

export const STOP_PAUSED_RUN = {
  kind: 'confirm',
  accepted: false,
} as const satisfies AgentLoopConfirmResponse

/** What the person decided on a usage-limit pause, for its settled transcript row; null otherwise. */
export function usageLimitPauseOutcome(
  interaction: AgentLoopConfirmInteraction,
  response: AgentLoopConfirmResponse,
) {
  if (!interaction.usageLimit) return null
  if (!response.accepted) return { accepted: false, label: 'Stopped' }
  const label =
    response.usageLimit?.choice === 'continue'
      ? `Continued on ${response.usageLimit.model}`
      : 'Waited for the reset'
  return { accepted: true, label }
}

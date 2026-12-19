import type {
  AgentLoopConfirmInteraction,
  AgentLoopConfirmResponse,
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { AgentInteractionEvent } from './types-chat-row'

/** A Run a provider's usage limit or exhausted credits paused for the person (ADR 0092). */
export type UsageLimitPauseRequest = AgentLoopConfirmInteraction & {
  readonly usageLimit: AgentLoopUsageLimitPause
}

export function isUsageLimitPauseRequest(
  interaction: AgentLoopInteraction,
): interaction is UsageLimitPauseRequest {
  return interaction.kind === 'confirm' && interaction.usageLimit !== undefined
}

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

/**
 * Whether the Run waits on a usage-limit pause nobody answered yet: its status row then says
 * nothing, since the docked card says why the Run is not working (ADR 0092).
 */
export function waitsOnUsageLimitPause(events: readonly AgentInteractionEvent[]) {
  const resolved = new Set<string>()
  for (const event of events) {
    if (event.type === 'agent_interaction_resolved') resolved.add(event.interactionId)
  }
  return events.some(
    (event) =>
      event.type === 'agent_interaction_request' &&
      isUsageLimitPauseRequest(event.interaction) &&
      !resolved.has(event.interaction.interactionId),
  )
}

import { interactionWaitsForPerson } from '@shared/domain/interaction-respondents'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { authorizeTargetForCaller } from './local-session-derived-authority'

/**
 * The capability `requests-list` needs to show a request: the one that answers it, except for a
 * request only a person answers, which every reader of the Session sees. It carries
 * `respondents: 'person'`, so an agent learns it waits for the person and stops trying (ADR 0088,
 * amended 2026-12-16); the transcript already shows it to the same readers.
 */
function capabilityToList(interaction: AgentLoopInteraction) {
  if (interactionWaitsForPerson(interaction)) return 'sessions:read' as const
  return interaction.kind === 'confirm' && interaction.purpose === 'authorization'
    ? ('sessions:approve' as const)
    : ('sessions:respond' as const)
}

export function canListInteraction(
  caller: LocalSessionCallerIdentity,
  target: Parameters<typeof authorizeTargetForCaller>[1],
  interaction: AgentLoopInteraction,
) {
  return authorizeTargetForCaller(caller, target, [capabilityToList(interaction)]).authorized
}

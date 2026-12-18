import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'

/**
 * Why an answer to a usage-limit pause is refused (ADR 0091), or undefined when it may settle it.
 * A usage-limit choice answers only a usage-limit pause; Continue names one of the models the
 * pause offered, and Wait for reset needs a reset time. An accepted answer with no choice is
 * refused, so nothing continues on a model the person did not pick.
 */
export function usageLimitAnswerRefusal(input: {
  readonly interaction: Exclude<AgentLoopInteraction, { readonly kind: 'notify' }>
  readonly response: AgentLoopInteractionResponse
}) {
  if (input.response.kind !== 'confirm') return undefined
  const choice = input.response.usageLimit
  const pause = input.interaction.kind === 'confirm' ? input.interaction.usageLimit : undefined
  if (pause === undefined) {
    return choice === undefined ? undefined : 'Only a usage-limit pause takes a usage-limit choice.'
  }
  if (!input.response.accepted) {
    return choice === undefined ? undefined : 'Stop carries no usage-limit choice.'
  }
  if (choice === undefined) return 'Pick a model to continue on, wait for the reset, or stop.'
  if (choice.choice === 'wait-for-reset') {
    return pause.resetsAt === undefined
      ? 'The provider gave no reset time to wait for; pick a model or stop.'
      : undefined
  }
  return pause.choices.includes(choice.model)
    ? undefined
    : 'The picked model is not one this pause offers.'
}

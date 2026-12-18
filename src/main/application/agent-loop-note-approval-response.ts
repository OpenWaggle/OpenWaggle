import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'

/**
 * Edited note text answers only an approved note save (#622 decision 15); any other answer that
 * carries it is refused, so a removal or a declined save cannot smuggle in a note.
 */
export function noteTextIsValid(input: {
  readonly interaction: Exclude<AgentLoopInteraction, { readonly kind: 'notify' }>
  readonly response: AgentLoopInteractionResponse
}) {
  if (input.response.kind !== 'confirm' || input.response.noteText === undefined) return true
  return (
    input.interaction.kind === 'confirm' &&
    input.interaction.note?.change === 'save' &&
    input.response.accepted
  )
}

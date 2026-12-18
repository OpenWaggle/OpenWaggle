import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { AgentTransportInteractionResolvedEvent } from '@shared/types/stream'
import { agentLoopInteractionMessage } from './agent-loop-interaction-view'
import { usageLimitPauseOutcome } from './usage-limit-pause-model'

/** The user's edit of a note save they approved, if they edited it. */
function editedNoteText(
  interaction: AgentLoopInteraction,
  response: AgentLoopInteractionResponse | undefined,
) {
  if (interaction.kind !== 'confirm' || !interaction.note) return undefined
  return response?.kind === 'confirm' ? response.noteText : undefined
}

/**
 * What the user decided on a note save or removal that waited for them (#622 decision 15), or
 * null for any other confirmation. A save they edited says so, since the row then shows their text.
 */
function noteApprovalOutcome(
  interaction: Extract<AgentLoopInteraction, { kind: 'confirm' }>,
  response: Extract<AgentLoopInteractionResponse, { kind: 'confirm' }>,
) {
  if (!interaction.note) return null
  const edited = editedNoteText(interaction, response) !== undefined
  const labels =
    interaction.note.change === 'save'
      ? { yes: edited ? 'Saved · edited by you' : 'Saved', no: 'Not saved' }
      : { yes: 'Removed', no: 'Not removed' }
  return { accepted: response.accepted, label: response.accepted ? labels.yes : labels.no }
}

/** The person's decision on a note approval or a usage-limit pause (ADR 0091), or null. */
export function settledConfirmationOutcome(
  interaction: Extract<AgentLoopInteraction, { kind: 'confirm' }>,
  response: Extract<AgentLoopInteractionResponse, { kind: 'confirm' }>,
) {
  return noteApprovalOutcome(interaction, response) ?? usageLimitPauseOutcome(interaction, response)
}

/**
 * A settled row's text. A note save the user edited before approving shows the text that was
 * saved, not the agent's, with the line that said why it asked.
 */
export function settledInteractionMessage(
  interaction: AgentLoopInteraction,
  resolution: AgentTransportInteractionResolvedEvent | undefined,
) {
  const edited = editedNoteText(interaction, resolution?.response)
  if (edited !== undefined && interaction.kind === 'confirm' && interaction.note) {
    return `${edited}\n\n${interaction.note.reason}`
  }
  return agentLoopInteractionMessage(interaction)
}

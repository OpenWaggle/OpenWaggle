/**
 * Who may answer an agent-loop interaction (ADR 0088, amended 2026-12-16). Most interactions take
 * an answer from any caller holding the capability. One the Host marks `respondents: 'person'`
 * waits for a person: an answer from a Session agent, the CLI, an MCP client or the Host itself
 * is refused, whatever its capabilities or Authorization mode.
 */
import type { AgentLoopInteraction } from '../types/agent-loop-interaction'

/**
 * Where an answer comes from. `person`: a person surface, the desktop app's window (a Paired
 * client joins it when pairing ships, ADR 0080). `automation`: anything else, which an agent can
 * drive: the Hive tool, the CLI, an MCP client, or the Host answering on its own (full access).
 */
export type InteractionRespondent = 'person' | 'automation'

type RespondentFields = Pick<AgentLoopInteraction, 'respondents'> & {
  readonly note?: unknown
  readonly usageLimit?: unknown
}

/** Whether only a person may answer the interaction. */
export function interactionWaitsForPerson(interaction: RespondentFields) {
  return interaction.respondents === 'person'
}

/** Whether an answer from `respondent` may settle the interaction. */
export function respondentMayAnswer(
  interaction: RespondentFields,
  respondent: InteractionRespondent,
) {
  return respondent === 'person' || !interactionWaitsForPerson(interaction)
}

/** The sentence an answer from anywhere but a person surface is refused with. */
export function personOnlyRefusalMessage(interaction: RespondentFields) {
  if (interaction.note !== undefined) {
    return 'Only a person can answer a note approval; it is waiting in the app.'
  }
  if (interaction.usageLimit !== undefined) {
    // ADR 0092: only the person picks the model a paused Run continues on, or waits, or stops it.
    return 'Only a person can answer a usage-limit pause; it is waiting in the app.'
  }
  return 'Only a person can answer this request; it is waiting in the app.'
}

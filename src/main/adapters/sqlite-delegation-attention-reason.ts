/**
 * The reason of the latest transition of the Delegation row `contracts` into `needs_attention`,
 * read only while it is in that state. For a Worker's help request it is the text the Worker gave
 * `delegation_state`; for a Host-set failure, the Host's own line. The Hive panel shows it on a
 * stuck Worker's card (ADR 0059).
 */
export function attentionReasonSql(contracts: string) {
  return `CASE WHEN ${contracts}.state = 'needs_attention' THEN (
    SELECT attention_transitions.reason FROM delegation_state_transitions AS attention_transitions
    WHERE attention_transitions.delegation_id = ${contracts}.id
      AND attention_transitions.to_state = 'needs_attention'
    ORDER BY attention_transitions.created_at DESC, attention_transitions.id DESC LIMIT 1
  ) END`
}

/** A reason is the Worker agent's own text: the Host sends at most this many characters of it. */
export const MAX_ATTENTION_REASON_LENGTH = 280

/** One line of at most `MAX_ATTENTION_REASON_LENGTH` characters, or nothing for a blank reason. */
export function shortAttentionReason(reason: string | null) {
  const line = reason?.replace(/\s+/gu, ' ').trim() ?? ''
  if (line === '') return null
  return line.length > MAX_ATTENTION_REASON_LENGTH
    ? `${line.slice(0, MAX_ATTENTION_REASON_LENGTH - 1).trimEnd()}…`
    : line
}

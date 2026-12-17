import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'

/**
 * The note a report outcome carries when its source is the parent of a target Worker that asked
 * it for help (ADR 0059, amended 2026-12-14). A report never changes a Delegation, so it does not
 * answer the request: the Worker stays `needs_attention`, and once the parent goes idle the person
 * sees it stuck. The note tells the parent's agent right away how to answer instead.
 */
export const OPEN_HELP_REQUEST_NOTE =
  'This report did not answer the request for help of the Worker(s) in openHelpRequests: a report never changes a Delegation. Answer with steer while the Worker runs, or with follow_up or message when it is idle.'

export interface OpenHelpRequest {
  readonly sessionId: string
  readonly delegationId: string
}

const NO_OPEN_HELP_REQUESTS: { readonly openHelpRequests?: readonly OpenHelpRequest[] } = {}

/**
 * The outcome fields for the report's target Workers whose request for help, made to the report's
 * source, is open: none, or `openHelpRequests` with the `note`.
 */
export function openHelpRequestFields(
  sql: SqlClient.SqlClient,
  input: { readonly sourceSessionId: string; readonly targetSessionIds: readonly string[] },
) {
  if (input.targetSessionIds.length === 0) return Effect.succeed(NO_OPEN_HELP_REQUESTS)
  return sql<{ readonly session_id: string; readonly delegation_id: string }>`
    SELECT child_session_id AS session_id, id AS delegation_id
    FROM delegation_contracts
    WHERE parent_session_id = ${input.sourceSessionId}
      AND child_session_id IN ${sql.in(input.targetSessionIds)}
      AND state = ${'needs_attention'} AND attention_cause = ${'worker_request'}
    ORDER BY child_session_id
  `.pipe(
    Effect.map((rows) =>
      rows.length === 0
        ? NO_OPEN_HELP_REQUESTS
        : {
            openHelpRequests: rows.map((row) => ({
              sessionId: row.session_id,
              delegationId: row.delegation_id,
            })),
            note: OPEN_HELP_REQUEST_NOTE,
          },
    ),
  )
}

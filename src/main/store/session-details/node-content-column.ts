import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionContentRead } from '../../ports/session-repository'

/**
 * The stored content of a tool result above which a bounded read leaves its output in the
 * database. Pi caps a tool's text output well under this, so what crosses it is an image or
 * another binary payload.
 */
export const BOUNDED_TOOL_RESULT_CONTENT_BYTES = 64 * 1024

/** What a bounded read returns as the result of a tool result whose output it left behind. */
export const BOUNDED_TOOL_OUTPUT_NOTE_PREFIX = 'Tool output not loaded: '

const CONTENT_BYTES = 'length(CAST(content_json AS BLOB))'

/**
 * SQLite replaces the output in place, so the payload never becomes a JavaScript string. Read
 * whole, a Session whose tools read 270 MB of screenshots allocated twice that, the rows and then
 * their parsed messages, to return a branch id or a project path. A tool result node holds one
 * part. Content whose first part holds no tool result comes back as it is stored (`json_set`
 * would otherwise create the path it was given). So would content that is not JSON, which the
 * table cannot hold today: the `session_node_search_insert` trigger reads every inserted row's
 * content with `json_each`.
 */
const BOUNDED_TOOL_RESULT_CONDITION = `kind = 'tool_result'
    AND ${CONTENT_BYTES} > ${String(BOUNDED_TOOL_RESULT_CONTENT_BYTES)}
    AND json_valid(content_json)
    AND json_type(content_json, '$.parts[0].toolResult.result') IS NOT NULL`

const BOUNDED_CONTENT_JSON = `CASE
  WHEN ${BOUNDED_TOOL_RESULT_CONDITION}
  THEN json_remove(
    json_set(
      content_json,
      '$.parts[0].toolResult.result',
      json_object('content', json_array(json_object(
        'type', 'text',
        'text', '${BOUNDED_TOOL_OUTPUT_NOTE_PREFIX}' || ${CONTENT_BYTES} || ' bytes of content'
      )))
    ),
    '$.parts[0].toolResult.details',
    '$.parts[0].toolResult.nestedCalls'
  )
  ELSE content_json
END AS content_json`

/** The `content_json` column of a `session_nodes` read, as `read` takes it. */
export function nodeContentJsonColumn(sql: SqlClient.SqlClient, read?: SessionContentRead) {
  return sql.literal(read?.toolOutput === 'bounded' ? BOUNDED_CONTENT_JSON : 'content_json')
}

/** 1 when a bounded read replaced this row's tool output, 0 when the row already carries full content. */
export function nodeContentTruncatedColumn(sql: SqlClient.SqlClient) {
  return sql.literal(
    `CASE WHEN ${BOUNDED_TOOL_RESULT_CONDITION} THEN 1 ELSE 0 END AS content_truncated`,
  )
}

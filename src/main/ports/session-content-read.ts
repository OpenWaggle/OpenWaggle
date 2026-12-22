import type {
  SessionDetailCursor,
  SessionWorkspaceRequest,
} from '@shared/types/session-transcript-window'

/**
 * What a read takes of a Session's tool output. A Session's tool results hold every image and
 * file its tools read, which can be hundreds of megabytes against a few of everything else.
 * `bounded` leaves the output (result, details and nested calls) of each tool result larger than
 * `BOUNDED_TOOL_RESULT_CONTENT_BYTES` in the database and returns a one-line note as its result.
 * It suits a caller that reads the Session for its fields, its structure or its text.
 */
export interface SessionContentRead {
  readonly toolOutput: 'bounded'
}

/** The read of a caller that never shows or forwards a past tool's output. */
export const BOUNDED_TOOL_OUTPUT: SessionContentRead = { toolOutput: 'bounded' }

/**
 * Options for a Session detail read: either bounding tool output (`SessionContentRead`) or
 * reading lightweight node structure first and hydrating only the messages a cursor/window returns.
 */
export interface SessionDetailRead {
  readonly toolOutput?: 'bounded'
  readonly cursor?: SessionDetailCursor
  /** Read before the nodes; required when `cursor` may reuse cached messages. */
  readonly nodeMutationRevision?: number | null
}

/**
 * Options for a Session workspace read: when `viewOnly` or `request` is set, tree nodes keep
 * bounded tool output and only uncached active-path entries in the requested window fetch full
 * tool output in a second SQLite query.
 */
export interface SessionWorkspaceReadOptions {
  readonly viewOnly?: boolean
  readonly request?: SessionWorkspaceRequest
  readonly nodeMutationRevision?: number | null
}

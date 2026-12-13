import { Schema, SchemaCheck } from '@shared/schema'
import { SessionNodeId } from '@shared/types/brand'
import { sessionInputIdSchema } from './session-input'

/** Most path entries one workspace read may ask for or say it holds. */
export const SESSION_WORKSPACE_MAX_ENTRIES = 100_000
/** Longest tree filter query the Host accepts. */
export const SESSION_TREE_SEARCH_MAX_QUERY_LENGTH = 1_024

const nodeIdSchema = sessionInputIdSchema.pipe(Schema.fromBrand('SessionNodeId', SessionNodeId))
const revisionSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

/**
 * Which part of the selected path a workspace read returns (ADR 0036 bounds the transferred
 * rows as well as the mounted ones). The window is always a suffix of the path: it ends at the
 * selected node and holds at least `minEntries` entries, and also `includeNodeId` when that node
 * is on the path, so a restored reading position deep in history is in it.
 */
export const sessionTranscriptWindowRequestSchema = Schema.Struct({
  minEntries: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
    Schema.check(SchemaCheck.lessThanOrEqualTo(SESSION_WORKSPACE_MAX_ENTRIES)),
  ),
  includeNodeId: Schema.optionalKey(Schema.NullOr(nodeIdSchema)),
})

export const sessionWorkspaceRequestSchema = Schema.Struct({
  window: Schema.optionalKey(sessionTranscriptWindowRequestSchema),
  /**
   * Nodes the caller already holds, read at `nodeMutationRevision`. While the Session's nodes
   * were only appended since, their entries come back without content (`contentOmitted`).
   */
  cached: Schema.optionalKey(
    Schema.Struct({
      nodeMutationRevision: revisionSchema,
      nodeIds: Schema.Array(nodeIdSchema).pipe(
        Schema.check(SchemaCheck.maxItems(SESSION_WORKSPACE_MAX_ENTRIES)),
      ),
    }),
  ),
})

/**
 * What the caller holds of a Session detail's messages. While the Session's nodes were only
 * appended since `nodeMutationRevision` and the active path still runs through the caller's
 * last message, the detail returns only the messages after it (`messagesDelta`).
 *
 * `messageCount` counts the active path's messages up to and including the caller's last one,
 * also when it holds only the newest of them. With `maxMessages` the detail carries at most that
 * many of the newest messages and says where they start (`messagesWindow`), so a long Session's
 * open moves the transcript's window rather than its whole history (ADR 0036).
 */
export const sessionDetailCursorSchema = Schema.Struct({
  nodeMutationRevision: revisionSchema,
  messageCount: revisionSchema,
  lastMessageId: Schema.NullOr(sessionInputIdSchema),
  maxMessages: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.positive()),
      Schema.check(SchemaCheck.lessThanOrEqualTo(SESSION_WORKSPACE_MAX_ENTRIES)),
    ),
  ),
})

/**
 * Where a Session tree search stopped: the last node it read, at the Session's node mutation
 * revision. While the revision holds, no node it read has changed, so the next search for the same
 * query reads only the nodes appended after it (review V2 P3-1).
 */
export const sessionTreeSearchCursorSchema = Schema.Struct({
  throughCreatedOrder: Schema.Number.pipe(Schema.check(SchemaCheck.int())),
  nodeMutationRevision: revisionSchema,
})

export const sessionTreeSearchQuerySchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_TREE_SEARCH_MAX_QUERY_LENGTH)),
)

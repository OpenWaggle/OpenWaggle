/**
 * The message Ask other models asks about, read from the Session's active branch in the Host's
 * database (v1.1, decisions 4 and 7), and the Turn checkpoint before it (ADR 0011): the commit
 * the code was at when the person sent it. The nodes are the persisted ones a fork targets.
 */
import { Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { ParallelWaggleAskMessage } from '../domain/parallel-waggle/parallel-waggle-ask-source'

interface UserNodeRow {
  readonly id: string
  readonly content_json: string
  readonly metadata_json: string
}

interface CheckpointRow {
  readonly snapshot_ref: string | null
}

const nodeContentSchema = Schema.Struct({
  parts: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  ),
})

const hostWrittenSchema = Schema.Struct({
  hiveWake: Schema.optionalKey(Schema.Unknown),
  changeRequestWatch: Schema.optionalKey(Schema.Unknown),
  visualizationCheck: Schema.optionalKey(Schema.Unknown),
})

function parseJson(text: string) {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return undefined
  }
}

/** The text and files of a user node, or null when the Host wrote it or it has neither. */
function messageOf(row: UserNodeRow) {
  const metadata = safeDecodeUnknown(hostWrittenSchema, parseJson(row.metadata_json) ?? {})
  if (
    metadata.success &&
    (metadata.data.hiveWake !== undefined ||
      metadata.data.changeRequestWatch !== undefined ||
      metadata.data.visualizationCheck !== undefined)
  ) {
    return null
  }
  const content = safeDecodeUnknown(nodeContentSchema, parseJson(row.content_json))
  if (!content.success) return null
  const text = content.data.parts
    .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
    .join('\n')
    .trim()
  if (text === '') return null
  return {
    nodeId: row.id,
    text,
    hasAttachments: content.data.parts.some((part) => part.type === 'attachment'),
  } satisfies ParallelWaggleAskMessage
}

/**
 * The person's messages on the Session's active branch, latest first: the walk from the head the
 * Session resumes at up through each node's parent.
 */
function activeBranchUserNodes(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<UserNodeRow>`
    WITH RECURSIVE branch(id, parent_id) AS (
      SELECT id, parent_id FROM session_nodes
      WHERE session_id = ${sessionId}
        AND id = (SELECT last_active_node_id FROM sessions WHERE id = ${sessionId})
      UNION ALL
      SELECT node.id, node.parent_id FROM session_nodes AS node
      JOIN branch ON node.id = branch.parent_id
      WHERE node.session_id = ${sessionId}
    )
    SELECT node.id, node.content_json, node.metadata_json
    FROM session_nodes AS node JOIN branch ON branch.id = node.id
    WHERE node.kind = 'user_message'
    ORDER BY node.path_depth DESC
  `
}

/** The snapshot commit of the latest Turn checkpoint anchored above `nodeId`, if any holds one. */
function checkpointBefore(sql: SqlClient.SqlClient, sessionId: string, nodeId: string) {
  return sql<CheckpointRow>`
    WITH RECURSIVE ancestors(id, parent_id, depth) AS (
      SELECT parent.id, parent.parent_id, parent.path_depth
      FROM session_nodes AS node JOIN session_nodes AS parent ON parent.id = node.parent_id
      WHERE node.session_id = ${sessionId} AND node.id = ${nodeId}
      UNION ALL
      SELECT node.id, node.parent_id, node.path_depth FROM session_nodes AS node
      JOIN ancestors ON node.id = ancestors.parent_id
      WHERE node.session_id = ${sessionId}
    )
    SELECT checkpoint.snapshot_ref
    FROM turn_checkpoints AS checkpoint JOIN ancestors ON checkpoint.anchor_node_id = ancestors.id
    WHERE checkpoint.session_id = ${sessionId} AND checkpoint.snapshot_ref IS NOT NULL
    ORDER BY ancestors.depth DESC, checkpoint.turn_index DESC
    LIMIT 1
  `
}

export function readAskMessage(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: string; readonly messageNodeId?: string },
) {
  return Effect.gen(function* () {
    const rows = yield* activeBranchUserNodes(sql, input.sessionId)
    const row =
      input.messageNodeId === undefined
        ? rows.find((candidate) => messageOf(candidate) !== null)
        : rows.find((candidate) => candidate.id === input.messageNodeId)
    const message = row === undefined ? null : messageOf(row)
    if (message === null) {
      return { message: null, missing: input.messageNodeId !== undefined, checkpointCommit: null }
    }
    const checkpoint = yield* checkpointBefore(sql, input.sessionId, message.nodeId)
    return {
      message,
      missing: false,
      checkpointCommit: checkpoint[0]?.snapshot_ref ?? null,
    }
  })
}

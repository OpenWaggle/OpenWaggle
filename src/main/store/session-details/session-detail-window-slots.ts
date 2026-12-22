import { Schema } from '@shared/schema'
import type { Message } from '@shared/types/agent'
import type { SessionDetail } from '@shared/types/session'
import { SESSION_NODE_KINDS } from '@shared/types/session-node'
import type { SessionDetailCursor } from '@shared/types/session-transcript-window'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { decodeSqlRows, sqliteIntegerSchema } from '../../adapters/sqlite-row-schema'
import type { SessionDetailRead } from '../../ports/session-repository'
import { yieldToEventLoop } from '../../utils/event-loop-slice'
import { MESSAGE_ENTRY_TYPE, TOOL_RESULT_KIND } from './constants'
import { hydrateStructuralSessionMessage } from './message-hydration'
import { nodeContentJsonColumn } from './node-content-column'
import { sessionNodeRevisionedContentRowSchema, type SessionNodeRow } from './types'

/**
 * Maximum `content_json` byte size read inline during Phase 1 of a cursor/windowed detail read.
 * Rows above this (large tool outputs, images, pasted attachments, long responses) return NULL in
 * Phase 1 and are fetched in Phase 2 only when they fall inside the uncached returned window.
 */
export const BOUNDED_DETAIL_INLINE_CONTENT_BYTES = 4 * 1024
/** Node ids per Phase 2 content query, keeping each synchronous `.all()` bounded. */
const DETAIL_CONTENT_BATCH_SIZE = 32

const nullableStringSchema = Schema.NullOr(Schema.String)

const sessionNodeWindowCandidateRowSchema = Schema.Struct({
  id: Schema.String,
  session_id: Schema.String,
  parent_id: nullableStringSchema,
  pi_entry_type: Schema.String,
  kind: Schema.Literals(SESSION_NODE_KINDS),
  role: Schema.NullOr(Schema.Literals(['user', 'assistant', 'system'])),
  timestamp_ms: Schema.Number,
  content_json: nullableStringSchema,
  metadata_json: nullableStringSchema,
  branch_hint_id: nullableStringSchema,
  path_depth: sqliteIntegerSchema,
  created_order: sqliteIntegerSchema,
  node_mutation_revision: Schema.NullOr(sqliteIntegerSchema),
})

export function selectWindowCandidateRows(sql: SqlClient.SqlClient, sessionId: string) {
  return sql`
    SELECT
      id, session_id, parent_id, pi_entry_type, kind, role, timestamp_ms,
      CASE
        WHEN kind IN ('branch_summary', 'compaction_summary', 'custom')
          OR length(CAST(content_json AS BLOB)) <= ${BOUNDED_DETAIL_INLINE_CONTENT_BYTES}
        THEN content_json
        ELSE NULL
      END AS content_json,
      CASE
        WHEN kind IN ('branch_summary', 'compaction_summary', 'custom')
          OR length(CAST(content_json AS BLOB)) <= ${BOUNDED_DETAIL_INLINE_CONTENT_BYTES}
        THEN metadata_json
        ELSE NULL
      END AS metadata_json,
      branch_hint_id, path_depth, created_order,
      (SELECT node_mutation_revision FROM session_control_states WHERE session_id = ${sessionId})
        AS node_mutation_revision
    FROM session_nodes
    WHERE session_id = ${sessionId}
    ORDER BY created_order ASC
  `.pipe(Effect.flatMap(decodeSqlRows(sessionNodeWindowCandidateRowSchema, 'session_nodes')))
}

export function selectNodeContentBatched(
  sql: SqlClient.SqlClient,
  sessionId: string,
  nodeIds: readonly string[],
  read: SessionDetailRead | undefined,
  expectedRevision: number | null,
) {
  return Effect.gen(function* () {
    const byId = new Map<
      string,
      { readonly content_json: string; readonly metadata_json: string }
    >()
    const contentRead =
      read?.toolOutput === 'bounded' ? { toolOutput: 'bounded' as const } : undefined
    let drifted = false
    for (let start = 0; start < nodeIds.length; start += DETAIL_CONTENT_BATCH_SIZE) {
      if (start > 0) yield* yieldToEventLoop
      const batch = nodeIds.slice(start, start + DETAIL_CONTENT_BATCH_SIZE)
      const rows = yield* sql`
        SELECT
          id,
          ${nodeContentJsonColumn(sql, contentRead)},
          metadata_json,
          (SELECT node_mutation_revision FROM session_control_states WHERE session_id = ${sessionId})
            AS node_mutation_revision
        FROM session_nodes
        WHERE session_id = ${sessionId}
          AND id IN (SELECT CAST(value AS TEXT) FROM json_each(${JSON.stringify(batch)}))
      `.pipe(Effect.flatMap(decodeSqlRows(sessionNodeRevisionedContentRowSchema, 'session_nodes')))
      for (const row of rows) {
        if (row.node_mutation_revision !== expectedRevision) {
          drifted = true
          break
        }
        byId.set(row.id, { content_json: row.content_json, metadata_json: row.metadata_json })
      }
      if (drifted) break
    }
    return { byId, drifted }
  })
}

export interface WindowCandidateRow extends Omit<SessionNodeRow, 'content_json' | 'metadata_json'> {
  readonly content_json: string | null
  readonly metadata_json: string | null
}

export type DetailMessageSlot =
  | {
      readonly kind: 'structural'
      readonly id: string
      readonly role: Message['role']
      readonly message: Message
    }
  | {
      readonly kind: 'node'
      readonly id: string
      readonly role: Message['role']
      readonly row: WindowCandidateRow
    }

export interface DetailSlotSlice {
  readonly selected: readonly DetailMessageSlot[]
  readonly messagesDelta?: SessionDetail['messagesDelta']
  readonly messagesWindow?: SessionDetail['messagesWindow']
}

function isStructuralKind(kind: WindowCandidateRow['kind']) {
  return kind === 'branch_summary' || kind === 'compaction_summary' || kind === 'custom'
}

function isMessageRow(row: WindowCandidateRow) {
  return (
    row.pi_entry_type === MESSAGE_ENTRY_TYPE ||
    row.kind === 'user_message' ||
    row.kind === 'assistant_message'
  )
}

function slotForActivePathRow(row: WindowCandidateRow) {
  if (isStructuralKind(row.kind)) {
    const structural = hydrateStructuralSessionMessage({
      ...row,
      content_json: row.content_json ?? '',
      metadata_json: row.metadata_json ?? '',
    })
    if (!structural) return null
    const slot: DetailMessageSlot = {
      kind: 'structural',
      id: String(structural.id),
      role: structural.role,
      message: structural,
    }
    return slot
  }
  if (row.kind === TOOL_RESULT_KIND) {
    const slot: DetailMessageSlot = { kind: 'node', id: row.id, role: row.role ?? 'assistant', row }
    return slot
  }
  if (!isMessageRow(row) || row.role === null) return null
  const slot: DetailMessageSlot = { kind: 'node', id: row.id, role: row.role, row }
  return slot
}

function isUnavailableMemorySlot(slot: DetailMessageSlot | undefined) {
  return slot?.kind === 'structural' && slot.message.metadata?.memory?.kind === 'unavailable'
}

/**
 * Builds the exact ordered message slots along the active path without hydrating message bodies,
 * applying the same "Memory unavailable" swap as `unavailableWarningsAfterTheirPrompt`.
 */
export function collectActiveMessageSlots(activePathRows: readonly WindowCandidateRow[]) {
  const slots: DetailMessageSlot[] = []
  for (const row of activePathRows) {
    const slot = slotForActivePathRow(row)
    if (slot) slots.push(slot)
  }
  for (let index = 0; index < slots.length - 1; index += 1) {
    const slot = slots[index]
    const next = slots[index + 1]
    if (isUnavailableMemorySlot(slot) && next?.role === 'user' && slot) {
      slots[index] = next
      slots[index + 1] = slot
      index += 1
    }
  }
  return slots
}

function cursorContinuesSlots(
  slots: readonly DetailMessageSlot[],
  cursor: SessionDetailCursor,
  revision: number | null,
) {
  if (revision === null || cursor.nodeMutationRevision !== revision) return false
  if (slots.length < cursor.messageCount) return false
  if (cursor.messageCount === 0) return cursor.lastMessageId === null
  return slots[cursor.messageCount - 1]?.id === cursor.lastMessageId
}

/** Slices active-path message slots to match `sessionDetailView` for a cursor/window request. */
export function sliceSlotsForCursor(
  slots: readonly DetailMessageSlot[],
  cursor: SessionDetailCursor,
  revision: number | null,
) {
  const pathLength = slots.length
  if (cursorContinuesSlots(slots, cursor, revision)) {
    const appendedCount = pathLength - cursor.messageCount
    if (cursor.maxMessages !== undefined && appendedCount > cursor.maxMessages) {
      const startIndex = Math.max(0, pathLength - cursor.maxMessages)
      const slice: DetailSlotSlice = {
        selected: slots.slice(startIndex),
        messagesWindow: { startIndex, pathLength },
      }
      return slice
    }
    const slice: DetailSlotSlice = {
      selected: slots.slice(cursor.messageCount),
      messagesDelta: { baseMessageCount: cursor.messageCount },
      ...(cursor.maxMessages === undefined
        ? {}
        : { messagesWindow: { startIndex: cursor.messageCount, pathLength } }),
    }
    return slice
  }
  if (cursor.maxMessages !== undefined) {
    const startIndex = Math.max(0, pathLength - cursor.maxMessages)
    const slice: DetailSlotSlice = {
      selected: slots.slice(startIndex),
      messagesWindow: { startIndex, pathLength },
    }
    return slice
  }
  const slice: DetailSlotSlice = { selected: slots }
  return slice
}

import { Schema } from '@shared/schema'
import type { Message } from '@shared/types/agent'
import { SessionNodeId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { SESSION_NODE_KINDS } from '@shared/types/session-node'
import type { SessionDetailCursor } from '@shared/types/session-transcript-window'
import { isAgentLoopAuditNode } from '@shared/utils/agent-loop-audit-node'
import { buildPiTranscriptPath } from '@shared/utils/session-entry-paths'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { decodeSqlRows, sqliteIntegerSchema } from '../../adapters/sqlite-row-schema'
import type { SessionDetailRead } from '../../ports/session-repository'
import { makeAttributedEventLoopSlicer, yieldToEventLoop } from '../../utils/event-loop-slice'
import { MESSAGE_ENTRY_TYPE, TOOL_RESULT_KIND } from './constants'
import {
  getActivePathRows,
  hydrateSessionMessage,
  hydrateStructuralSessionMessage,
  logSessionHydrationFailure,
} from './message-hydration'
import { unavailableWarningsAfterTheirPrompt } from './memory-marker-hydration'
import { nodeContentJsonColumn } from './node-content-column'
import {
  collectActiveMessageSlots,
  type DetailMessageSlot,
  sliceSlotsForCursor,
} from './session-detail-window-slots'
import { sessionNodeContentRowSchema, type SessionNodeRow, type SessionRow } from './types'

/**
 * Maximum `content_json` byte size read inline during Phase 1 of a cursor/windowed detail read.
 * Rows above this (large tool outputs, images, pasted attachments, long responses) return NULL in
 * Phase 1 and are fetched in Phase 2 only when they fall inside the uncached returned window.
 */
export const BOUNDED_DETAIL_INLINE_CONTENT_BYTES = 4 * 1024
/** Node ids per Phase 2 content query, keeping each synchronous `.all()` bounded. */
const DETAIL_CONTENT_BATCH_SIZE = 32
const HYDRATION_SLICE_CHECK_INTERVAL = 32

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
})

function selectWindowCandidateRows(sql: SqlClient.SqlClient, sessionId: string) {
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
      branch_hint_id, path_depth, created_order
    FROM session_nodes
    WHERE session_id = ${sessionId}
    ORDER BY created_order ASC
  `.pipe(Effect.flatMap(decodeSqlRows(sessionNodeWindowCandidateRowSchema, 'session_nodes')))
}

function selectNodeContentBatched(
  sql: SqlClient.SqlClient,
  sessionId: string,
  nodeIds: readonly string[],
  read: SessionDetailRead,
) {
  return Effect.gen(function* () {
    const byId = new Map<
      string,
      { readonly content_json: string; readonly metadata_json: string }
    >()
    const contentRead =
      read.toolOutput === 'bounded' ? { toolOutput: 'bounded' as const } : undefined
    for (let start = 0; start < nodeIds.length; start += DETAIL_CONTENT_BATCH_SIZE) {
      if (start > 0) yield* yieldToEventLoop
      const batch = nodeIds.slice(start, start + DETAIL_CONTENT_BATCH_SIZE)
      const rows = yield* sql`
        SELECT id, ${nodeContentJsonColumn(sql, contentRead)}, metadata_json
        FROM session_nodes
        WHERE session_id = ${sessionId}
          AND id IN (SELECT CAST(value AS TEXT) FROM json_each(${JSON.stringify(batch)}))
      `.pipe(Effect.flatMap(decodeSqlRows(sessionNodeContentRowSchema, 'session_nodes')))
      for (const row of rows) {
        byId.set(row.id, { content_json: row.content_json, metadata_json: row.metadata_json })
      }
    }
    return byId
  })
}

function hydrateSlotMessage(
  slot: DetailMessageSlot,
  fetchedById: ReadonlyMap<
    string,
    { readonly content_json: string; readonly metadata_json: string }
  >,
) {
  if (slot.kind === 'structural') return slot.message
  const fetched = fetchedById.get(slot.id)
  const contentJson = fetched?.content_json ?? slot.row.content_json
  const metadataJson = fetched?.metadata_json ?? slot.row.metadata_json
  if (contentJson === null || metadataJson === null) {
    throw new Error(`Missing message node content for ${slot.id}`)
  }
  return hydrateSessionMessage({
    ...slot.row,
    content_json: contentJson,
    metadata_json: metadataJson,
  })
}

function hydrateSelectedSlots(
  selected: readonly DetailMessageSlot[],
  fetchedById: ReadonlyMap<
    string,
    { readonly content_json: string; readonly metadata_json: string }
  >,
) {
  return Effect.gen(function* () {
    const messages: Message[] = []
    const slicer = makeAttributedEventLoopSlicer('session:hydrate-detail')
    let processed = 0
    try {
      for (const slot of selected) {
        messages.push(hydrateSlotMessage(slot, fetchedById))
        slicer.tick()
        processed += 1
        if (processed % HYDRATION_SLICE_CHECK_INTERVAL === 0) yield* slicer.yieldIfDue
      }
    } finally {
      slicer.finish()
    }
    return messages
  })
}

function hydrateRowMessage(row: SessionNodeRow) {
  if (row.kind === 'branch_summary' || row.kind === 'compaction_summary' || row.kind === 'custom') {
    return hydrateStructuralSessionMessage(row)
  }
  if (row.kind === TOOL_RESULT_KIND) return hydrateSessionMessage(row)
  const isMessage =
    row.pi_entry_type === MESSAGE_ENTRY_TYPE ||
    row.kind === 'user_message' ||
    row.kind === 'assistant_message'
  return isMessage && row.role !== null ? hydrateSessionMessage(row) : null
}

/**
 * Hydrates a Session detail with event-loop slicing and `session:hydrate-detail` attribution,
 * for non-cursor reads that need the full active path.
 */
export function hydrateSessionDetailSliced(
  sessionRow: SessionRow,
  nodeRows: readonly SessionNodeRow[],
  buildDetail: (
    sessionRow: SessionRow,
    messages: Message[],
    position: SessionDetail['resumePosition'] | null,
  ) => SessionDetail,
) {
  return Effect.gen(function* () {
    const position = sessionRow.last_active_node_id
      ? {
          nodeId: SessionNodeId(sessionRow.last_active_node_id),
          piEntryCount: nodeRows.filter(
            (row) => !isAgentLoopAuditNode({ kind: row.kind, contentJson: row.content_json }),
          ).length,
        }
      : null
    const activeRows = getActivePathRows(sessionRow.last_active_node_id, nodeRows)
    const hydrated = yield* Effect.result(
      Effect.gen(function* () {
        const messages: Message[] = []
        const slicer = makeAttributedEventLoopSlicer('session:hydrate-detail')
        let processed = 0
        try {
          for (const row of activeRows) {
            const message = hydrateRowMessage(row)
            if (message) messages.push(message)
            slicer.tick()
            processed += 1
            if (processed % HYDRATION_SLICE_CHECK_INTERVAL === 0) yield* slicer.yieldIfDue
          }
        } finally {
          slicer.finish()
        }
        return unavailableWarningsAfterTheirPrompt(messages)
      }),
    )
    if (hydrated._tag === 'Failure') {
      logSessionHydrationFailure(sessionRow, hydrated.failure)
      return null
    }
    return buildDetail(sessionRow, hydrated.success, position)
  })
}

/**
 * Two-phase SQLite read for `sessions:get-detail` with a cursor: Phase 1 omits large message
 * payloads, resolves the active path and cursor/window slice, and Phase 2 fetches full content
 * only for the uncached messages actually returned.
 */
export function loadWindowedSessionDetail(input: {
  readonly sql: SqlClient.SqlClient
  readonly sessionRow: SessionRow
  readonly read: SessionDetailRead & { readonly cursor: SessionDetailCursor }
  readonly buildDetail: (
    sessionRow: SessionRow,
    messages: Message[],
    position: SessionDetail['resumePosition'] | null,
  ) => SessionDetail
}) {
  return Effect.gen(function* () {
    const candidateRows = yield* selectWindowCandidateRows(input.sql, input.sessionRow.id)
    const position = input.sessionRow.last_active_node_id
      ? {
          nodeId: SessionNodeId(input.sessionRow.last_active_node_id),
          piEntryCount: candidateRows.filter(
            (row) =>
              !(
                row.kind === 'custom' &&
                isAgentLoopAuditNode({ kind: row.kind, contentJson: row.content_json ?? '' })
              ),
          ).length,
        }
      : null
    const activePathRows = buildPiTranscriptPath(
      input.sessionRow.last_active_node_id,
      candidateRows,
      { getId: (row) => row.id, getParentId: (row) => row.parent_id },
    )
    const slots = collectActiveMessageSlots(activePathRows)
    const revision = input.read.nodeMutationRevision ?? null
    const sliced = sliceSlotsForCursor(slots, input.read.cursor, revision)
    const missingIds = sliced.selected
      .filter(
        (slot): slot is Extract<DetailMessageSlot, { readonly kind: 'node' }> =>
          slot.kind === 'node' &&
          (slot.row.content_json === null || slot.row.metadata_json === null),
      )
      .map((slot) => slot.id)
    const fetchedById =
      missingIds.length > 0
        ? yield* selectNodeContentBatched(input.sql, input.sessionRow.id, missingIds, input.read)
        : new Map<string, { readonly content_json: string; readonly metadata_json: string }>()
    const hydrated = yield* Effect.result(hydrateSelectedSlots(sliced.selected, fetchedById))
    if (hydrated._tag === 'Failure') {
      logSessionHydrationFailure(input.sessionRow, hydrated.failure)
      return null
    }
    const base = input.buildDetail(input.sessionRow, hydrated.success, position)
    const detail: SessionDetail = {
      ...base,
      ...(revision === null ? {} : { nodeMutationRevision: revision }),
      ...(sliced.messagesDelta === undefined ? {} : { messagesDelta: sliced.messagesDelta }),
      ...(sliced.messagesWindow === undefined ? {} : { messagesWindow: sliced.messagesWindow }),
    }
    return detail
  })
}

import type { Message } from '@shared/types/agent'
import { SessionNodeId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { SessionDetailCursor } from '@shared/types/session-transcript-window'
import { isAgentLoopAuditNode } from '@shared/utils/agent-loop-audit-node'
import { sessionDetailView } from '@shared/utils/session-data-view'
import { buildPiTranscriptPath } from '@shared/utils/session-entry-paths'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionContentRead, SessionDetailRead } from '../../ports/session-repository'
import { makeAttributedEventLoopSlicer } from '../../utils/event-loop-slice'
import { MESSAGE_ENTRY_TYPE, TOOL_RESULT_KIND } from './constants'
import {
  getActivePathRows,
  hydrateSessionMessage,
  hydrateStructuralSessionMessage,
  logSessionHydrationFailure,
} from './message-hydration'
import { unavailableWarningsAfterTheirPrompt } from './memory-marker-hydration'
import {
  BOUNDED_DETAIL_INLINE_CONTENT_BYTES,
  collectActiveMessageSlots,
  type DetailMessageSlot,
  selectNodeContentBatched,
  selectWindowCandidateRows,
  sliceSlotsForCursor,
} from './session-detail-window-slots'
import type { SessionNodeRow, SessionRow } from './types'

export { BOUNDED_DETAIL_INLINE_CONTENT_BYTES }

const HYDRATION_SLICE_CHECK_INTERVAL = 32
/** Initial two-phase read plus one retry when Phase 2 detects a concurrent mutation. */
const WINDOWED_DETAIL_MAX_ATTEMPTS = 2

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

function hydrateItemsSliced<T>(items: readonly T[], hydrate: (item: T) => Message | null) {
  return Effect.gen(function* () {
    const messages: Message[] = []
    const slicer = makeAttributedEventLoopSlicer('session:hydrate-detail')
    let processed = 0
    try {
      for (const item of items) {
        let message: Message | null
        try {
          message = hydrate(item)
        } catch (error) {
          return yield* Effect.fail(error)
        }
        if (message) messages.push(message)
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
    const hydrated = yield* Effect.result(hydrateItemsSliced(activeRows, hydrateRowMessage))
    if (hydrated._tag === 'Failure') {
      logSessionHydrationFailure(sessionRow, hydrated.failure)
      return null
    }
    try {
      return buildDetail(
        sessionRow,
        unavailableWarningsAfterTheirPrompt(hydrated.success),
        position,
      )
    } catch (error) {
      logSessionHydrationFailure(sessionRow, error)
      return null
    }
  })
}

function attemptWindowedSessionDetail(input: {
  readonly sql: SqlClient.SqlClient
  readonly sessionRow: SessionRow
  readonly read: SessionDetailRead & { readonly cursor: SessionDetailCursor }
  readonly revision: number | null
  readonly buildDetail: (
    sessionRow: SessionRow,
    messages: Message[],
    position: SessionDetail['resumePosition'] | null,
  ) => SessionDetail
}) {
  return Effect.gen(function* () {
    const candidateRows = yield* selectWindowCandidateRows(input.sql, input.sessionRow.id)
    const phase1Revision = candidateRows[0]?.node_mutation_revision ?? null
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
    let slots: DetailMessageSlot[]
    try {
      slots = collectActiveMessageSlots(activePathRows)
    } catch (error) {
      logSessionHydrationFailure(input.sessionRow, error)
      return { status: 'done' as const, detail: null }
    }
    const sliced = sliceSlotsForCursor(slots, input.read.cursor, input.revision)
    const missingIds = sliced.selected
      .filter(
        (slot): slot is Extract<DetailMessageSlot, { readonly kind: 'node' }> =>
          slot.kind === 'node' &&
          (slot.row.content_json === null || slot.row.metadata_json === null),
      )
      .map((slot) => slot.id)
    let fetchedById: ReadonlyMap<
      string,
      { readonly content_json: string; readonly metadata_json: string }
    > = new Map()
    if (missingIds.length > 0) {
      const fetched = yield* selectNodeContentBatched(
        input.sql,
        input.sessionRow.id,
        missingIds,
        input.read,
        phase1Revision,
      )
      if (fetched.drifted || missingIds.some((id) => !fetched.byId.has(id))) {
        return { status: 'inconsistent' as const }
      }
      fetchedById = fetched.byId
    }
    const hydrated = yield* Effect.result(
      hydrateItemsSliced(sliced.selected, (slot) => hydrateSlotMessage(slot, fetchedById)),
    )
    if (hydrated._tag === 'Failure') {
      logSessionHydrationFailure(input.sessionRow, hydrated.failure)
      return { status: 'done' as const, detail: null }
    }
    let base: SessionDetail
    try {
      base = input.buildDetail(input.sessionRow, hydrated.success, position)
    } catch (error) {
      logSessionHydrationFailure(input.sessionRow, error)
      return { status: 'done' as const, detail: null }
    }
    const detail: SessionDetail = {
      ...base,
      ...(input.revision === null ? {} : { nodeMutationRevision: input.revision }),
      ...(sliced.messagesDelta === undefined ? {} : { messagesDelta: sliced.messagesDelta }),
      ...(sliced.messagesWindow === undefined ? {} : { messagesWindow: sliced.messagesWindow }),
    }
    return { status: 'done' as const, detail }
  })
}

/**
 * Two-phase SQLite read for `sessions:get-detail` with a cursor: Phase 1 omits large message
 * payloads, resolves the active path and cursor/window slice, and Phase 2 fetches full content
 * only for the uncached messages actually returned. If a concurrent mutation removes a Phase 2
 * row or bumps `node_mutation_revision` between Phase 1 and Phase 2, retries once and then falls
 * back to an atomic full read.
 */
export function loadWindowedSessionDetail<E, R>(input: {
  readonly sql: SqlClient.SqlClient
  readonly sessionRow: SessionRow
  readonly read: SessionDetailRead & { readonly cursor: SessionDetailCursor }
  readonly buildDetail: (
    sessionRow: SessionRow,
    messages: Message[],
    position: SessionDetail['resumePosition'] | null,
  ) => SessionDetail
  readonly reloadSessionRow: () => Effect.Effect<SessionRow | null, E, R>
  readonly selectFullNodeRows: (
    read?: SessionContentRead,
  ) => Effect.Effect<readonly SessionNodeRow[], E, R>
}) {
  return Effect.gen(function* () {
    for (let attempt = 0; attempt < WINDOWED_DETAIL_MAX_ATTEMPTS; attempt += 1) {
      const currentSessionRow = attempt === 0 ? input.sessionRow : yield* input.reloadSessionRow()
      if (!currentSessionRow) return null
      const result = yield* attemptWindowedSessionDetail({
        sql: input.sql,
        sessionRow: currentSessionRow,
        read: input.read,
        revision: attempt === 0 ? (input.read.nodeMutationRevision ?? null) : null,
        buildDetail: input.buildDetail,
      })
      if (result.status === 'done') return result.detail
    }
    const contentRead: SessionContentRead | undefined =
      input.read.toolOutput === 'bounded' ? { toolOutput: 'bounded' } : undefined
    const snapshot = yield* input.sql.withTransaction(
      Effect.gen(function* () {
        const fullSessionRow = yield* input.reloadSessionRow()
        if (!fullSessionRow) return null
        const fullNodeRows = yield* input.selectFullNodeRows(contentRead)
        return { fullSessionRow, fullNodeRows }
      }),
    )
    if (!snapshot) return null
    const fullDetail = yield* hydrateSessionDetailSliced(
      snapshot.fullSessionRow,
      snapshot.fullNodeRows,
      input.buildDetail,
    )
    return fullDetail ? sessionDetailView(fullDetail, input.read.cursor, null) : null
  })
}

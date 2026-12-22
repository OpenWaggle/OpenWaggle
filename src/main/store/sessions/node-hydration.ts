import { Schema } from '@shared/schema'
import {
  PI_WAGGLE_MODE_STATE_CUSTOM_TYPE,
  PI_WAGGLE_TURN_CUSTOM_TYPE,
} from '@openwaggle/pi-waggle/protocol'
import { OPENWAGGLE_RUN_IDENTITY_CUSTOM_TYPE } from '@shared/constants/run-identity'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionNode } from '@shared/types/session'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import { makeAttributedEventLoopSlicer } from '../../utils/event-loop-slice'
import {
  hydrateSessionMessage,
  hydrateStructuralSessionMessage,
} from '../session-details/message-hydration'
import { isSilentMemoryOpeningNode } from '../session-details/memory-marker-hydration'
import type { SessionNodeRow } from '../session-details/types'
import { CUSTOM_MESSAGE_ENTRY_TYPE, MESSAGE_ENTRY_TYPE } from './constants'
import { parseJson } from './json'

const HYDRATION_SLICE_CHECK_INTERVAL = 32

export function buildSessionNodes(nodeRows: readonly SessionNodeRow[]) {
  const visibleParentById = buildVisibleParentByRowId(nodeRows)
  const visibleDepthById = new Map<string, number>()

  return nodeRows.flatMap((row) =>
    isHiddenProjectionRow(row)
      ? []
      : [hydrateSessionNode(row, visibleParentById, visibleDepthById)],
  )
}

/**
 * Hydrates tree nodes while yielding back to the event loop when a synchronous stretch reaches
 * `EVENT_LOOP_SLICE_BUDGET_MS`, attributing any slow stretch to `session:hydrate-tree`.
 */
export function buildSessionNodesSliced(nodeRows: readonly SessionNodeRow[]) {
  return Effect.gen(function* () {
    const slicer = makeAttributedEventLoopSlicer('session:hydrate-tree')
    const nodes: SessionNode[] = []
    let processed = 0
    try {
      const visibleParentById = buildVisibleParentByRowId(nodeRows)
      const visibleDepthById = new Map<string, number>()
      for (const row of nodeRows) {
        if (!isHiddenProjectionRow(row)) {
          nodes.push(hydrateSessionNode(row, visibleParentById, visibleDepthById))
        }
        slicer.tick()
        processed += 1
        if (processed % HYDRATION_SLICE_CHECK_INTERVAL === 0) yield* slicer.yieldIfDue
      }
    } finally {
      slicer.finish()
    }
    return nodes
  })
}

/** Replaces a bounded node's message and raw content with full stored content from a Phase 2 read. */
export function withFullSessionNodeContent(
  node: SessionNode,
  content: Pick<SessionNodeRow, 'content_json' | 'metadata_json'>,
) {
  const row: SessionNodeRow = {
    id: String(node.id),
    session_id: String(node.sessionId),
    parent_id: node.parentId ? String(node.parentId) : null,
    pi_entry_type: node.piEntryType,
    kind: node.kind,
    role: node.role ?? null,
    timestamp_ms: node.timestampMs,
    content_json: content.content_json,
    metadata_json: content.metadata_json,
    branch_hint_id: node.branchId ? String(node.branchId) : null,
    path_depth: node.pathDepth,
    created_order: node.createdOrder,
  }
  const message = hydrateNodeMessage(row)
  return {
    ...node,
    ...(message === undefined ? {} : { message }),
    contentJson: content.content_json,
    metadataJson: content.metadata_json,
  } satisfies SessionNode
}

export function visibleNodeIdForHead(
  headNodeId: string | null,
  nodeRows: readonly SessionNodeRow[],
) {
  if (!headNodeId) return null

  const rowById = new Map(nodeRows.map((row) => [row.id, row]))
  const headRow = rowById.get(headNodeId)
  if (!headRow) return null
  if (!isHiddenProjectionRow(headRow)) return headNodeId
  return findVisibleParentId(headRow.parent_id, rowById)
}

function isHiddenProjectionRow(row: SessionNodeRow) {
  return isHiddenCustomMessageRow(row) || isHiddenCustomStateRow(row)
}

const customMessageMetadataSchema = Schema.Struct({
  display: Schema.optionalKey(Schema.Unknown),
  customType: Schema.optionalKey(Schema.Unknown),
})

function isHiddenCustomMessageRow(row: SessionNodeRow) {
  if (row.pi_entry_type !== CUSTOM_MESSAGE_ENTRY_TYPE) return false
  const metadata = parseJson(row.metadata_json, `node:${row.id}:metadata`)
  return (
    isRecord(metadata) &&
    Schema.is(customMessageMetadataSchema)(metadata) &&
    (metadata.display === false || metadata.customType === PI_WAGGLE_TURN_CUSTOM_TYPE)
  )
}

/** State entries that are never part of the conversation shown in the Session tree. */
const HIDDEN_STATE_CUSTOM_TYPES = new Set<string>([
  PI_WAGGLE_MODE_STATE_CUSTOM_TYPE,
  OPENWAGGLE_RUN_IDENTITY_CUSTOM_TYPE,
])

function isHiddenCustomStateRow(row: SessionNodeRow) {
  if (row.pi_entry_type !== 'custom') return false
  // Memory's opening shows as the "notes loaded" line when it loaded notes (#622 decision 20).
  if (isSilentMemoryOpeningNode(row)) return true
  const content = parseJson(row.content_json, `node:${row.id}:content`)
  return (
    isRecord(content) &&
    Schema.is(customMessageMetadataSchema)(content) &&
    HIDDEN_STATE_CUSTOM_TYPES.has(String(content.customType))
  )
}

function buildVisibleParentByRowId(rows: readonly SessionNodeRow[]) {
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const visibleParentById = new Map<string, string | null>()

  for (const row of rows) {
    if (!isHiddenProjectionRow(row)) {
      visibleParentById.set(row.id, findVisibleParentId(row.parent_id, rowById))
    }
  }
  return visibleParentById
}

function findVisibleParentId(
  parentId: string | null,
  rowById: ReadonlyMap<string, SessionNodeRow>,
) {
  let currentParentId = parentId
  while (currentParentId) {
    const parent = rowById.get(currentParentId)
    if (!parent) return null
    if (!isHiddenProjectionRow(parent)) return currentParentId
    currentParentId = parent.parent_id
  }
  return null
}

function getVisiblePathDepth(
  rowId: string,
  visibleParentById: ReadonlyMap<string, string | null>,
  depthById: Map<string, number>,
): number {
  const cached = depthById.get(rowId)
  if (cached !== undefined) return cached

  const parentId = visibleParentById.get(rowId) ?? null
  const depth = parentId ? getVisiblePathDepth(parentId, visibleParentById, depthById) + 1 : 0
  depthById.set(rowId, depth)
  return depth
}

function hydrateSessionNode(
  row: SessionNodeRow,
  visibleParentById: ReadonlyMap<string, string | null>,
  visibleDepthById: Map<string, number>,
) {
  const parentId = visibleParentById.get(row.id) ?? null
  const message = hydrateNodeMessage(row)
  return {
    id: SessionNodeId(row.id),
    sessionId: SessionId(row.session_id),
    parentId: parentId ? SessionNodeId(parentId) : null,
    piEntryType: row.pi_entry_type,
    kind: row.kind,
    ...(row.role === null ? {} : { role: row.role }),
    timestampMs: row.timestamp_ms,
    createdOrder: row.created_order,
    pathDepth: getVisiblePathDepth(row.id, visibleParentById, visibleDepthById),
    branchId: row.branch_hint_id ? SessionBranchId(row.branch_hint_id) : null,
    ...(message === undefined ? {} : { message }),
    contentJson: row.content_json,
    metadataJson: row.metadata_json,
  }
}

function hydrateNodeMessage(row: SessionNodeRow) {
  if (row.kind === 'tool_result') return hydrateSessionMessage(row)
  if (
    row.role !== null &&
    (row.pi_entry_type === MESSAGE_ENTRY_TYPE ||
      row.kind === 'user_message' ||
      row.kind === 'assistant_message')
  ) {
    return hydrateSessionMessage(row)
  }
  return hydrateStructuralSessionMessage(row) ?? undefined
}

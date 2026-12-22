import { decodeSqlRows } from '../../adapters/sqlite-row-schema'
import {
  sessionActiveRunRowSchema,
  sessionBranchRowSchema,
  sessionBranchStateRowSchema,
  sessionSummaryRowSchema,
  sessionTreeUiStateRowSchema,
} from './types'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import type { SessionContentTree, SessionNode } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import type { SessionContentRead } from '../../ports/session-repository'
import type { SessionNodeRow } from '../session-details'
import {
  nodeContentJsonColumn,
  nodeContentTruncatedColumn,
} from '../session-details/node-content-column'
import { runStoreEffect } from '../store-runtime'
import { EMPTY_INDEX } from './constants'
import {
  buildSessionNodesSliced,
  fallbackBranches,
  fallbackBranchStates,
  hydrateBranch,
  hydrateBranchState,
  hydrateSessionSummary,
  hydrateUiState,
  interruptedRunsByBranchId,
  sessionSummaryColumns,
  visibleNodeIdForHead,
} from './hydration'
import { attachSessionLineage, loadSessionLineageRows } from './session-list'
import type { SessionBranchRow, SessionBranchStateRow } from './types'

type SessionTreeNodeRow = SessionNodeRow & {
  readonly content_truncated?: number
  readonly node_mutation_revision?: number | null
}

export async function getSessionTree(sessionId: SessionId, read?: SessionContentRead) {
  return runStoreEffect(
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.map(loadSessionTreeWithSql(sql, sessionId, read), (loaded) => loaded?.tree ?? null),
    ),
  )
}

/**
 * Loads a Session's tree on an active SQLite connection, yielding during node hydration and
 * reporting which node ids had large tool output left in SQLite when `read` is bounded.
 */
export function loadSessionTreeWithSql(
  sql: SqlClient.SqlClient,
  sessionId: SessionId,
  read?: SessionContentRead,
) {
  return Effect.gen(function* () {
    const data = yield* loadSessionTreeRows(sql, sessionId, read)
    const sessionRow = data.sessionRows[EMPTY_INDEX]
    if (!sessionRow) return null

    const session = attachSessionLineage(
      [hydrateSessionSummary(sessionRow)],
      yield* loadSessionLineageRows(sql, [String(sessionId)]),
    )[EMPTY_INDEX]
    if (!session) return null

    const truncatedNodeIds = new Set<string>()
    let nodeMutationRevision: number | null = null
    if (read?.toolOutput === 'bounded') {
      nodeMutationRevision = data.nodeRows[EMPTY_INDEX]?.node_mutation_revision ?? null
      for (const row of data.nodeRows) {
        if (row.content_truncated === 1) truncatedNodeIds.add(row.id)
      }
    }
    const nodes = yield* buildSessionNodesSliced(data.nodeRows)
    const interruptedRunByBranchId = interruptedRunsByBranchId(data.activeRunRows)

    const tree: SessionContentTree = {
      session,
      nodes,
      branches: buildTreeBranches(
        session,
        nodes,
        data.nodeRows,
        data.branchRows,
        interruptedRunByBranchId,
      ),
      branchStates: buildTreeBranchStates(session, data.branchStateRows),
      uiState: data.uiStateRows[EMPTY_INDEX] ? hydrateUiState(data.uiStateRows[EMPTY_INDEX]) : null,
    }
    return { tree, truncatedNodeIds, nodeMutationRevision }
  })
}

function loadSessionTreeRows(
  sql: SqlClient.SqlClient,
  sessionId: SessionId,
  read?: SessionContentRead,
) {
  return Effect.gen(function* () {
    const sessionRows = yield* loadSessionRows(sql, sessionId)
    const nodeRows = yield* loadNodeRows(sql, sessionId, read)
    const branchRows = yield* loadBranchRows(sql, sessionId)
    const branchStateRows = yield* loadBranchStateRows(sql, branchRows)
    const uiStateRows = yield* loadTreeUiRows(sql, sessionId)
    const activeRunRows = yield* loadInterruptedActiveRunRows(sql, sessionId)
    return { sessionRows, nodeRows, branchRows, branchStateRows, uiStateRows, activeRunRows }
  })
}

function loadSessionRows(sql: SqlClient.SqlClient, sessionId: SessionId) {
  return sql`
    SELECT
      ${sessionSummaryColumns(sql)}
    FROM sessions
    WHERE id = ${sessionId}
    LIMIT 1
  `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
}

function loadNodeRows(sql: SqlClient.SqlClient, sessionId: SessionId, read?: SessionContentRead) {
  if (read?.toolOutput === 'bounded') {
    return sql<SessionTreeNodeRow>`
      SELECT
        id,
        session_id,
        parent_id,
        pi_entry_type,
        kind,
        role,
        timestamp_ms,
        ${nodeContentJsonColumn(sql, read)},
        ${nodeContentTruncatedColumn(sql)},
        (SELECT node_mutation_revision FROM session_control_states WHERE session_id = ${sessionId})
          AS node_mutation_revision,
        metadata_json,
        branch_hint_id,
        path_depth,
        created_order
      FROM session_nodes
      WHERE session_id = ${sessionId}
      ORDER BY created_order ASC
    `
  }
  return sql<SessionTreeNodeRow>`
    SELECT
      id,
      session_id,
      parent_id,
      pi_entry_type,
      kind,
      role,
      timestamp_ms,
      content_json,
      metadata_json,
      branch_hint_id,
      path_depth,
      created_order
    FROM session_nodes
    WHERE session_id = ${sessionId}
    ORDER BY created_order ASC
  `
}

function loadBranchRows(sql: SqlClient.SqlClient, sessionId: SessionId) {
  return sql`
    SELECT
      id,
      session_id,
      source_node_id,
      head_node_id,
      name,
      is_main,
      archived_at,
      created_at,
      updated_at
    FROM session_branches
    WHERE session_id = ${sessionId}
    ORDER BY created_at ASC
  `.pipe(Effect.flatMap(decodeSqlRows(sessionBranchRowSchema, 'session_branches')))
}

function loadBranchStateRows(sql: SqlClient.SqlClient, branchRows: readonly SessionBranchRow[]) {
  return branchRows.length > 0
    ? sql`
        SELECT
          branch_id,
          future_mode,
          waggle_config_json,
          last_active_at,
          ui_state_json
        FROM session_branch_state
        WHERE branch_id IN ${sql.in(branchRows.map((branch) => branch.id))}
      `.pipe(Effect.flatMap(decodeSqlRows(sessionBranchStateRowSchema, 'session_branch_state')))
    : Effect.succeed([])
}

/** The tree's UI state with its read receipt, as every other tree UI state read selects it. */
function loadTreeUiRows(sql: SqlClient.SqlClient, sessionId: SessionId) {
  return sql`
    SELECT
      session_tree_ui_state.session_id,
      expanded_node_ids_json,
      expanded_node_ids_touched,
      branches_sidebar_collapsed,
      session_visit_receipts.last_visited_at,
      session_tree_ui_state.updated_at
    FROM session_tree_ui_state
    LEFT JOIN session_visit_receipts
      ON session_visit_receipts.session_id = session_tree_ui_state.session_id
    WHERE session_tree_ui_state.session_id = ${sessionId}
    LIMIT 1
  `.pipe(Effect.flatMap(decodeSqlRows(sessionTreeUiStateRowSchema, 'session_tree_ui_state')))
}

function loadInterruptedActiveRunRows(sql: SqlClient.SqlClient, sessionId: SessionId) {
  return sql`
    SELECT
      run_id,
      session_id,
      branch_id,
      run_mode,
      status,
      runtime_json,
      updated_at
    FROM session_active_runs
    WHERE session_id = ${sessionId}
      AND status = ${'interrupted'}
    ORDER BY updated_at DESC
  `.pipe(Effect.flatMap(decodeSqlRows(sessionActiveRunRowSchema, 'session_active_runs')))
}

function buildTreeBranches(
  session: ReturnType<typeof hydrateSessionSummary>,
  nodes: readonly SessionNode[],
  nodeRows: readonly SessionNodeRow[],
  branchRows: readonly SessionBranchRow[],
  interruptedRunByBranchId: ReturnType<typeof interruptedRunsByBranchId>,
) {
  return branchRows.length > 0
    ? branchRows.map((row) =>
        hydrateBranch(
          { ...row, head_node_id: visibleNodeIdForHead(row.head_node_id, nodeRows) },
          interruptedRunByBranchId,
        ),
      )
    : fallbackBranches(session, nodes, interruptedRunByBranchId)
}

function buildTreeBranchStates(
  session: ReturnType<typeof hydrateSessionSummary>,
  branchStateRows: readonly SessionBranchStateRow[],
) {
  return branchStateRows.length > 0
    ? branchStateRows.map(hydrateBranchState)
    : fallbackBranchStates(session)
}

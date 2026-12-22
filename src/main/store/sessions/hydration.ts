import type * as SqlClient from 'effect/sql/SqlClient'
import { safeDecodeUnknown } from '@shared/schema'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type {
  SessionBranch,
  SessionBranchState,
  SessionInterruptedRun,
  SessionNode,
  SessionSummary,
} from '@shared/types/session'
import { createWaggleModelBinding, type WaggleConfig } from '@shared/types/waggle'
import { interruptedRunsByBranchId } from './active-run-hydration'
import { DEFAULT_UI_STATE_JSON, MAIN_BRANCH_NAME, STANDARD_FUTURE_MODE } from './constants'
import { parseJson } from './json'
import { expandedNodeIdsSchema, waggleConfigSchema } from './schemas'
import type {
  SessionActiveRunRow,
  SessionBranchRow,
  SessionBranchStateRow,
  SessionLatestRunRow,
  SessionSummaryRow,
  SessionTreeUiStateRow,
} from './types'
import { SESSION_SUMMARY_COLUMN_NAMES } from './types'

export { hydrateRecoverableActiveRun, interruptedRunsByBranchId } from './active-run-hydration'
export {
  buildSessionNodes,
  buildSessionNodesSliced,
  visibleNodeIdForHead,
  withFullSessionNodeContent,
} from './node-hydration'

export function mainBranchId(sessionId: SessionId) {
  return SessionBranchId(`${sessionId}:${MAIN_BRANCH_NAME}`)
}

export function normalizeSessionListLimit(limit?: number) {
  return limit ?? -1
}

export function hydrateSessionRows(rows: readonly SessionSummaryRow[]) {
  const sessions = rows.map(hydrateSessionSummary)
  return sessions.length > 0 ? sessions : null
}

export function sessionIdsForQuery(sessions: readonly SessionSummary[]) {
  return sessions.map((session) => String(session.id))
}

export function fallbackMainBranch(session: SessionSummary) {
  return {
    id: mainBranchId(session.id),
    sessionId: session.id,
    sourceNodeId: null,
    headNodeId: session.lastActiveNodeId ?? null,
    name: MAIN_BRANCH_NAME,
    isMain: true,
    archivedAt: null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
}

export function attachArchivedBranchState(
  sessions: readonly SessionSummary[],
  branchRows: readonly SessionBranchRow[],
) {
  const branchesBySessionId = new Map<string, SessionBranch[]>()
  for (const row of branchRows) {
    const branches = branchesBySessionId.get(row.session_id) ?? []
    branches.push(hydrateBranch(row))
    branchesBySessionId.set(row.session_id, branches)
  }

  return sessions.map((session) => ({
    ...session,
    branches: branchesBySessionId.get(String(session.id)) ?? [],
    treeUiState: null,
  }))
}

export function attachSessionNavigationState(
  sessions: readonly SessionSummary[],
  branchRows: readonly SessionBranchRow[],
  uiStateRows: readonly SessionTreeUiStateRow[],
  activeRunRows: readonly SessionActiveRunRow[],
  latestRunRows: readonly SessionLatestRunRow[],
) {
  const branchesBySessionId = visibleBranchesBySessionId(branchRows, activeRunRows)
  const uiStateBySessionId = new Map(
    uiStateRows.map((row) => [row.session_id, hydrateUiState(row)]),
  )
  const latestRunBySessionId = new Map(latestRunRows.map((row) => [row.session_id, row]))

  return sessions.map((session) => {
    const latestRun = latestRunBySessionId.get(String(session.id))
    const summary: SessionSummary = {
      ...session,
      branches: branchesBySessionId.get(String(session.id)) ?? [fallbackMainBranch(session)],
      treeUiState: uiStateBySessionId.get(String(session.id)) ?? null,
      ...(latestRun
        ? { latestRun: { status: latestRun.status, updatedAt: latestRun.updated_at } }
        : {}),
    }
    return summary
  })
}

export function hydrateBranch(
  row: SessionBranchRow,
  interruptedRunByBranchId?: ReadonlyMap<string, SessionInterruptedRun>,
) {
  const interruptedRun = interruptedRunByBranchId?.get(row.id)
  return {
    id: SessionBranchId(row.id),
    sessionId: SessionId(row.session_id),
    sourceNodeId: row.source_node_id ? SessionNodeId(row.source_node_id) : null,
    headNodeId: row.head_node_id ? SessionNodeId(row.head_node_id) : null,
    name: row.name,
    isMain: row.is_main === 1,
    ...(row.archived_at === null ? {} : { archived: true }),
    archivedAt: row.archived_at,
    ...(interruptedRun === undefined ? {} : { interruptedRun }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function hydrateBranchState(row: SessionBranchStateRow) {
  const waggleConfig = parseWaggleConfig(row.waggle_config_json)
  return {
    branchId: SessionBranchId(row.branch_id),
    futureMode: row.future_mode,
    ...(waggleConfig === undefined ? {} : { waggleConfig }),
    lastActiveAt: row.last_active_at,
    uiStateJson: row.ui_state_json,
  }
}

export function hydrateUiState(row: SessionTreeUiStateRow) {
  return {
    sessionId: SessionId(row.session_id),
    expandedNodeIds: parseExpandedNodeIds(row.expanded_node_ids_json),
    expandedNodeIdsTouched: row.expanded_node_ids_touched === 1,
    branchesSidebarCollapsed: row.branches_sidebar_collapsed === 1,
    ...(row.last_visited_at === null ? {} : { lastVisitedAt: row.last_visited_at }),
    updatedAt: row.updated_at,
  }
}

export function hydrateSessionSummary(row: SessionSummaryRow) {
  const summary: SessionSummary = {
    id: SessionId(row.id),
    title: row.title,
    projectPath: row.project_path,
    ...(row.archived === 1 ? { archived: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastActiveNodeId: row.last_active_node_id ? SessionNodeId(row.last_active_node_id) : null,
    lastActiveBranchId: row.last_active_branch_id
      ? SessionBranchId(row.last_active_branch_id)
      : null,
    workspaceKind: row.environment_mode === 'worktree' ? 'worktree' : 'local',
    worktreePath: row.worktree_path,
  }
  return summary
}

export function fallbackBranchStates(session: SessionSummary) {
  const branchState = {
    branchId: mainBranchId(session.id),
    futureMode: STANDARD_FUTURE_MODE,
    lastActiveAt: session.updatedAt,
    uiStateJson: DEFAULT_UI_STATE_JSON,
  } satisfies SessionBranchState

  return [branchState]
}

export function fallbackBranches(
  session: SessionSummary,
  nodes: readonly SessionNode[],
  interruptedRunByBranchId: ReadonlyMap<string, SessionInterruptedRun>,
) {
  const lastNode = nodes[nodes.length - 1]
  const interruptedRun = interruptedRunByBranchId.get(String(mainBranchId(session.id)))
  return [
    {
      id: mainBranchId(session.id),
      sessionId: session.id,
      sourceNodeId: null,
      headNodeId: lastNode?.id ?? null,
      name: MAIN_BRANCH_NAME,
      isMain: true,
      archivedAt: null,
      ...(interruptedRun === undefined ? {} : { interruptedRun }),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    },
  ]
}

function visibleBranchesBySessionId(
  branchRows: readonly SessionBranchRow[],
  activeRunRows: readonly SessionActiveRunRow[],
) {
  const branchesBySessionId = new Map<string, SessionBranch[]>()
  const interruptedRunByBranchId = interruptedRunsByBranchId(activeRunRows)
  for (const row of branchRows) {
    if (row.archived_at !== null) continue
    const branches = branchesBySessionId.get(row.session_id) ?? []
    branches.push(hydrateBranch(row, interruptedRunByBranchId))
    branchesBySessionId.set(row.session_id, branches)
  }
  return branchesBySessionId
}

function parseExpandedNodeIds(raw: string) {
  const parsed = safeDecodeUnknown(
    expandedNodeIdsSchema,
    parseJson(raw, 'tree-ui:expanded-node-ids'),
  )
  return parsed.success ? parsed.data.map((id) => SessionNodeId(id)) : []
}

function parseWaggleConfig(raw: string | null) {
  if (!raw) return undefined

  const parsed = safeDecodeUnknown(waggleConfigSchema, parseJson(raw, 'branch-state:waggle-config'))
  if (!parsed.success) return undefined

  const config: WaggleConfig = {
    ...parsed.data,
    agents: [
      { ...parsed.data.agents[0], model: createWaggleModelBinding(parsed.data.agents[0].model) },
      { ...parsed.data.agents[1], model: createWaggleModelBinding(parsed.data.agents[1].model) },
    ],
  }
  return config
}

/**
 * The {@link SessionSummaryRow} column list as a SQL fragment.
 *
 * Lives here rather than in `types.ts` so the type module stays free of a SQL dependency.
 */
export function sessionSummaryColumns(sql: SqlClient.SqlClient, qualifier?: string) {
  const prefix = qualifier ? `${qualifier}.` : ''
  return sql.literal(SESSION_SUMMARY_COLUMN_NAMES.map((column) => `${prefix}${column}`).join(', '))
}

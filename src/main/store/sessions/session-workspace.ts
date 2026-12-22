import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import type {
  SessionContentWorkspace,
  SessionNode,
  SessionWorkspaceSelection,
} from '@shared/types/session'
import { transcriptWindowStart } from '@shared/utils/session-data-view'
import * as Effect from 'effect/Effect'
import { decodeSqlRows } from '../../adapters/sqlite-row-schema'
import {
  BOUNDED_TOOL_OUTPUT,
  type SessionWorkspaceReadOptions,
} from '../../ports/session-repository'
import { makeAttributedEventLoopSlicer, yieldToEventLoop } from '../../utils/event-loop-slice'
import { sessionNodeContentRowSchema } from '../session-details/types'
import { runStoreEffect } from '../store-runtime'
import { withFullSessionNodeContent } from './hydration'
import { getSessionTree, loadSessionTreeWithSql } from './session-tree'
import { buildSessionWorkspace } from './workspace'

/** Node ids per Phase 2 content read, keeping each synchronous `.all()` bounded. */
const WORKSPACE_CONTENT_BATCH_SIZE = 32

function reusableWorkspaceNodeIds(options: SessionWorkspaceReadOptions) {
  const cached = options.request?.cached
  const revision = options.nodeMutationRevision
  if (!cached || revision === null || revision === undefined) return null
  if (cached.nodeMutationRevision !== revision) return null
  return new Set(cached.nodeIds.map(String))
}

function uncachedTruncatedWindowIds(
  workspace: SessionContentWorkspace,
  truncatedNodeIds: ReadonlySet<string>,
  options: SessionWorkspaceReadOptions,
) {
  if (truncatedNodeIds.size === 0) return []
  const path = workspace.transcriptPath
  const startIndex = options.request?.window
    ? transcriptWindowStart(path, options.request.window)
    : 0
  const cachedIds = reusableWorkspaceNodeIds(options)
  const needed: string[] = []
  for (let index = startIndex; index < path.length; index += 1) {
    const entry = path[index]
    if (!entry) continue
    const id = String(entry.node.id)
    if (!truncatedNodeIds.has(id)) continue
    if (cachedIds?.has(id)) continue
    needed.push(id)
  }
  return needed
}

function selectFullNodeContentBatched(
  sql: SqlClient.SqlClient,
  sessionId: SessionId,
  nodeIds: readonly string[],
) {
  return Effect.gen(function* () {
    const byId = new Map<
      string,
      { readonly content_json: string; readonly metadata_json: string }
    >()
    for (let start = 0; start < nodeIds.length; start += WORKSPACE_CONTENT_BATCH_SIZE) {
      if (start > 0) yield* yieldToEventLoop
      const batch = nodeIds.slice(start, start + WORKSPACE_CONTENT_BATCH_SIZE)
      const rows = yield* sql`
        SELECT id, content_json, metadata_json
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

function hydrateFullWindowNodes(
  workspace: SessionContentWorkspace,
  contentById: ReadonlyMap<
    string,
    { readonly content_json: string; readonly metadata_json: string }
  >,
) {
  return Effect.gen(function* () {
    const hydratedById = new Map<string, SessionNode>()
    const slicer = makeAttributedEventLoopSlicer('session:hydrate-tree')
    try {
      for (const entry of workspace.transcriptPath) {
        const id = String(entry.node.id)
        const content = contentById.get(id)
        if (!content) continue
        hydratedById.set(id, withFullSessionNodeContent(entry.node, content))
        slicer.tick()
        yield* slicer.yieldIfDue
      }
    } finally {
      slicer.finish()
    }
    const transcriptPath = workspace.transcriptPath.map((entry) => {
      const full = hydratedById.get(String(entry.node.id))
      return full ? { ...entry, node: full } : entry
    })
    const nodes = workspace.tree.nodes.map((node) => hydratedById.get(String(node.id)) ?? node)
    const result: SessionContentWorkspace = {
      ...workspace,
      tree: { ...workspace.tree, nodes },
      transcriptPath,
    }
    return result
  })
}

/**
 * Loads a Session's workspace. One-off callers without `options` receive the full tree as before.
 * Host UI callers (`viewOnly` or a window `request`) run a two-phase SQLite read: Phase 1 loads
 * the tree with `BOUNDED_TOOL_OUTPUT`, resolves the active transcript window, and subtracts cached
 * node ids; Phase 2 fetches full `content_json` only for uncached truncated nodes in that window.
 */
export async function getSessionWorkspace(
  sessionId: SessionId,
  selection?: SessionWorkspaceSelection,
  options?: SessionWorkspaceReadOptions,
) {
  if (!options?.viewOnly && !options?.request) {
    const tree = await getSessionTree(sessionId)
    return tree ? buildSessionWorkspace(tree, selection) : null
  }
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const loaded = yield* loadSessionTreeWithSql(sql, sessionId, BOUNDED_TOOL_OUTPUT)
      if (!loaded) return null
      const workspace = buildSessionWorkspace(loaded.tree, selection)
      const neededIds = uncachedTruncatedWindowIds(workspace, loaded.truncatedNodeIds, options)
      if (neededIds.length === 0) return workspace
      const contentById = yield* selectFullNodeContentBatched(sql, sessionId, neededIds)
      return yield* hydrateFullWindowNodes(workspace, contentById)
    }),
  )
}

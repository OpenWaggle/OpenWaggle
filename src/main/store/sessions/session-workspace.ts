import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import type {
  SessionContentWorkspace,
  SessionNode,
  SessionWorkspaceSelection,
} from '@shared/types/session'
import { transcriptWindowStart } from '@shared/utils/session-data-view'
import * as Effect from 'effect/Effect'
import {
  BOUNDED_TOOL_OUTPUT,
  type SessionWorkspaceReadOptions,
} from '../../ports/session-repository'
import { makeAttributedEventLoopSlicer } from '../../utils/event-loop-slice'
import { selectNodeContentBatched } from '../session-details/session-detail-window-slots'
import { runStoreEffect } from '../store-runtime'
import { withFullSessionNodeContent } from './hydration'
import { getSessionTree, loadSessionTreeWithSql } from './session-tree'
import { buildSessionWorkspace } from './workspace'

/** Initial two-phase read plus one retry when Phase 2 detects a concurrent mutation. */
const WORKSPACE_TWO_PHASE_MAX_ATTEMPTS = 2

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

function attemptBoundedWorkspace(
  sql: SqlClient.SqlClient,
  sessionId: SessionId,
  selection: SessionWorkspaceSelection | undefined,
  options: SessionWorkspaceReadOptions,
) {
  return Effect.gen(function* () {
    const loaded = yield* loadSessionTreeWithSql(sql, sessionId, BOUNDED_TOOL_OUTPUT)
    if (!loaded) return { status: 'done' as const, workspace: null }
    const workspace = buildSessionWorkspace(loaded.tree, selection)
    const neededIds = uncachedTruncatedWindowIds(workspace, loaded.truncatedNodeIds, options)
    if (neededIds.length === 0) return { status: 'done' as const, workspace }
    const fetched = yield* selectNodeContentBatched(
      sql,
      String(sessionId),
      neededIds,
      undefined,
      loaded.nodeMutationRevision,
    )
    if (fetched.drifted || neededIds.some((id) => !fetched.byId.has(id))) {
      return { status: 'inconsistent' as const }
    }
    return {
      status: 'done' as const,
      workspace: yield* hydrateFullWindowNodes(workspace, fetched.byId),
    }
  })
}

/**
 * Loads a Session's workspace. One-off callers without `options` receive the full tree as before.
 * Host UI callers (`viewOnly` or a window `request`) run a two-phase SQLite read: Phase 1 loads
 * the tree with `BOUNDED_TOOL_OUTPUT`, resolves the active transcript window, and subtracts cached
 * node ids; Phase 2 fetches full `content_json` only for uncached truncated nodes in that window.
 * If a concurrent mutation removes a Phase 2 row or bumps `node_mutation_revision` between Phase 1
 * and Phase 2, retries once without stale cached ids and then falls back to an atomic full read so
 * a bounded placeholder is never surfaced as real content.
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
      for (let attempt = 0; attempt < WORKSPACE_TWO_PHASE_MAX_ATTEMPTS; attempt += 1) {
        const attemptOptions = attempt === 0 ? options : { ...options, nodeMutationRevision: null }
        const result = yield* attemptBoundedWorkspace(sql, sessionId, selection, attemptOptions)
        if (result.status === 'done') return result.workspace
      }
      const fullLoaded = yield* sql.withTransaction(loadSessionTreeWithSql(sql, sessionId))
      return fullLoaded ? buildSessionWorkspace(fullLoaded.tree, selection) : null
    }),
  )
}

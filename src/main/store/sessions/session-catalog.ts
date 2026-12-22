import { decodeSqlRows } from '../../adapters/sqlite-row-schema'
import { sessionSummaryRowSchema } from './types'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'
import type { SessionSummary } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import { runStoreEffect } from '../store-runtime'
import { countHiveNeedsYou } from './hive-needs-you-count'
import { attachHiveWorkerAttention } from './hive-worker-attention'
import {
  attachArchivedBranchState,
  hydrateSessionRows,
  sessionIdsForQuery,
  sessionSummaryColumns,
} from './hydration'
import { hydrateSessionNavigationRows, loadArchivedBranchRows } from './session-list'
import { searchProjectPage } from './session-project-catalog-cache'
import type { SessionSummaryRow } from './types'

function projectPathsPage(rows: readonly { readonly project_path: string }[], limit: number) {
  const paths = rows.slice(0, limit).map((row) => row.project_path)
  const lastPath = paths.at(-1)
  return {
    paths,
    ...(rows.length > limit && lastPath ? { nextCursor: lastPath } : {}),
  }
}

function queryUnfilteredProjectPage(
  sql: SqlClient.SqlClient,
  limit: number,
  afterPath: string | undefined,
) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly project_path: string }>`
      SELECT DISTINCT project_path
      FROM sessions INDEXED BY idx_sessions_project_catalog_cursor
      WHERE archived = 0 AND project_path IS NOT NULL AND project_path > ${afterPath ?? ''}
      ORDER BY project_path LIMIT ${limit + 1}
    `
    return projectPathsPage(rows, limit)
  })
}

function decodeCatalogCursor(cursor?: string) {
  if (!cursor) return null
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      typeof value !== 'object' ||
      value === null ||
      !('updatedAt' in value) ||
      typeof value.updatedAt !== 'number' ||
      !('sessionId' in value) ||
      typeof value.sessionId !== 'string'
    ) {
      throw new Error('invalid shape')
    }
    return { updatedAt: value.updatedAt, sessionId: value.sessionId }
  } catch {
    throw new Error('Session catalog cursor is invalid.')
  }
}

function encodeCatalogCursor(session: SessionSummary) {
  return Buffer.from(
    JSON.stringify({ updatedAt: session.updatedAt, sessionId: String(session.id) }),
  ).toString('base64url')
}

function catalogPage(sessions: readonly SessionSummary[], limit: number) {
  const page = sessions.slice(0, limit)
  const last = page.at(-1)
  return {
    sessions: page,
    ...(sessions.length > limit && last ? { nextCursor: encodeCatalogCursor(last) } : {}),
  }
}

function loadSessionRowsById(sql: SqlClient.SqlClient, sessionIds: readonly string[]) {
  const emptyRows: readonly SessionSummaryRow[] = []
  if (sessionIds.length === 0) return Effect.succeed(emptyRows)
  return sql`
    SELECT ${sessionSummaryColumns(sql)} FROM sessions WHERE id IN ${sql.in(sessionIds)}
  `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
}

/**
 * Keyset page of the Sessions the sidebar lists: Queens and independent Sessions, never a Worker
 * of either lineage (ADR 0051, amended 2026-12-22). Workers live in the Hive panel, which pages
 * them itself; a Hive root carries the Workers its line reports (`lineage.workerAttention`), so
 * the sidebar loads none to count them.
 */
export async function listSessionCatalogPage(
  archived: boolean,
  limit: number,
  encodedCursor?: string,
  pendingRequests: ReadonlyMap<string, HivePendingRequest> = new Map(),
) {
  const cursor = decodeCatalogCursor(encodedCursor)
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql`
        SELECT ${sessionSummaryColumns(sql)} FROM sessions
        WHERE archived = ${archived ? 1 : 0}
          AND NOT EXISTS (
            SELECT 1 FROM session_spawn_lineage AS live
            WHERE live.child_session_id = sessions.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM session_lineage AS historical
            WHERE historical.session_id = sessions.id
          )
          AND (${cursor?.updatedAt ?? null} IS NULL
            OR updated_at < ${cursor?.updatedAt ?? null}
            OR (updated_at = ${cursor?.updatedAt ?? null} AND id < ${cursor?.sessionId ?? null}))
        ORDER BY updated_at DESC, id DESC LIMIT ${limit + 1}
      `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
      const page = catalogPage(yield* hydrateSessionNavigationRows(sql, rows), limit)
      return {
        ...page,
        sessions: yield* attachHiveWorkerAttention(sql, page.sessions, pendingRequests),
      }
    }),
  )
}

/** Indexed keyset page over distinct project paths, including older Sessions. */
export async function listSessionProjectPage(
  limit: number,
  afterPath?: string,
  search?: string,
  matchingDisplayNamePaths: readonly string[] = [],
) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return search
        ? yield* searchProjectPage(sql, limit, afterPath, search, matchingDisplayNamePaths)
        : yield* queryUnfilteredProjectPage(sql, limit, afterPath)
    }),
  )
}

/** Exact active-project authorization without hydrating an unbounded Session list. */
export async function hasActiveSessionProjectPath(paths: readonly string[]) {
  if (paths.length === 0) return false
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly project_path: string }>`
        SELECT project_path FROM sessions INDEXED BY idx_sessions_project_catalog_cursor
        WHERE project_path IN ${sql.in([...new Set(paths)])} AND archived = 0 LIMIT 1
      `
      return rows.length > 0
    }),
  )
}

/**
 * `pendingRequests`, the Host's parked requests, are passed by a read for the sidebar: a Hive root
 * it returns then carries the Workers its line reports, as on a catalog page.
 */
export async function listSessionsByIds(
  sessionIds: readonly SessionId[],
  pendingRequests?: ReadonlyMap<string, HivePendingRequest>,
) {
  if (sessionIds.length === 0) return []
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const hydrated = yield* hydrateSessionNavigationRows(
        sql,
        yield* loadSessionRowsById(sql, sessionIds.map(String)),
      )
      const sessions = pendingRequests
        ? yield* attachHiveWorkerAttention(sql, hydrated, pendingRequests)
        : hydrated
      const byId = new Map(sessions.map((session) => [session.id, session]))
      return sessionIds.flatMap((id) => {
        const session = byId.get(id)
        return session ? [session] : []
      })
    }),
  )
}

export async function listHiveSessionCatalogPage(
  sessionId: SessionId,
  limit: number,
  encodedCursor?: string,
) {
  const cursor = decodeCatalogCursor(encodedCursor)
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const parents = yield* sql<{ readonly parent_session_id: string | null }>`
        SELECT COALESCE(live.parent_session_id, historical.parent_session_id)
          AS parent_session_id
        FROM sessions
        LEFT JOIN session_spawn_lineage AS live ON live.child_session_id = sessions.id
        LEFT JOIN session_lineage AS historical ON historical.session_id = sessions.id
        WHERE sessions.id = ${sessionId} LIMIT 1
      `
      const contextIds = [
        String(sessionId),
        ...(parents[0]?.parent_session_id ? [parents[0].parent_session_id] : []),
      ]
      const context = yield* hydrateSessionNavigationRows(
        sql,
        yield* loadSessionRowsById(sql, contextIds),
      )
      const rows = yield* sql`
        SELECT ${sessionSummaryColumns(sql, 'sessions')} FROM sessions
        LEFT JOIN session_spawn_lineage AS live ON live.child_session_id = sessions.id
        LEFT JOIN session_lineage AS historical ON historical.session_id = sessions.id
        WHERE COALESCE(live.parent_session_id, historical.parent_session_id) = ${sessionId}
          AND (${cursor?.updatedAt ?? null} IS NULL
            OR sessions.updated_at < ${cursor?.updatedAt ?? null}
            OR (sessions.updated_at = ${cursor?.updatedAt ?? null}
              AND sessions.id < ${cursor?.sessionId ?? null}))
        ORDER BY sessions.updated_at DESC, sessions.id DESC LIMIT ${limit + 1}
      `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
      const workerPage = catalogPage(yield* hydrateSessionNavigationRows(sql, rows), limit)
      return {
        context,
        workers: workerPage.sessions,
        ...(workerPage.nextCursor ? { nextCursor: workerPage.nextCursor } : {}),
      }
    }),
  )
}

/** Keyset page of every Session of a Hive under its Queen, at any depth (ADR 0051). */
export async function listHiveTreeSessionCatalogPage(
  sessionId: SessionId,
  limit: number,
  encodedCursor?: string,
  pendingRequests: ReadonlyMap<string, HivePendingRequest> = new Map(),
) {
  const cursor = decodeCatalogCursor(encodedCursor)
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const roots = yield* sql<{ readonly root_id: string | null }>`
        SELECT COALESCE(live.hive_root_session_id, sessions.id) AS root_id
        FROM sessions
        LEFT JOIN session_spawn_lineage AS live ON live.child_session_id = sessions.id
        WHERE sessions.id = ${sessionId} LIMIT 1
      `
      const rootId = roots[0]?.root_id
      if (!rootId) return { root: null, members: [], needsYouCount: 0 }
      const rootRows = yield* loadSessionRowsById(sql, [rootId])
      // Hydrated like every member, so the root carries its lineage (role, Worker counts).
      const root = (yield* hydrateSessionNavigationRows(sql, rootRows))[0] ?? null
      const memberRows = yield* sql`
        SELECT ${sessionSummaryColumns(sql, 'sessions')} FROM sessions
        JOIN session_spawn_lineage AS live ON live.child_session_id = sessions.id
        WHERE live.hive_root_session_id = ${rootId}
          AND sessions.id != ${rootId}
          AND (${cursor?.updatedAt ?? null} IS NULL
            OR sessions.updated_at < ${cursor?.updatedAt ?? null}
            OR (sessions.updated_at = ${cursor?.updatedAt ?? null}
              AND sessions.id < ${cursor?.sessionId ?? null}))
        ORDER BY sessions.updated_at DESC, sessions.id DESC LIMIT ${limit + 1}
      `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
      const memberPage = catalogPage(yield* hydrateSessionNavigationRows(sql, memberRows), limit)
      const needsYouCount = yield* countHiveNeedsYou(sql, rootId, pendingRequests)
      return {
        root,
        members: memberPage.sessions,
        needsYouCount,
        ...(memberPage.nextCursor ? { nextCursor: memberPage.nextCursor } : {}),
      }
    }),
  )
}

/** Keyset page of active Sessions that contain at least one archived branch. */
export async function listArchivedSessionBranchCatalogPage(limit: number, encodedCursor?: string) {
  const cursor = decodeCatalogCursor(encodedCursor)
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql`
        SELECT ${sessionSummaryColumns(sql)} FROM sessions
        WHERE archived = 0
          AND EXISTS (
            SELECT 1 FROM session_branches
            WHERE session_branches.session_id = sessions.id
              AND session_branches.archived_at IS NOT NULL
          )
          AND (${cursor?.updatedAt ?? null} IS NULL
            OR updated_at < ${cursor?.updatedAt ?? null}
            OR (updated_at = ${cursor?.updatedAt ?? null} AND id < ${cursor?.sessionId ?? null}))
        ORDER BY updated_at DESC, id DESC LIMIT ${limit + 1}
      `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
      const page = catalogPage(hydrateSessionRows(rows) ?? [], limit)
      if (page.sessions.length === 0) return page
      return {
        ...page,
        sessions: attachArchivedBranchState(
          page.sessions,
          yield* loadArchivedBranchRows(sql, sessionIdsForQuery(page.sessions)),
        ),
      }
    }),
  )
}

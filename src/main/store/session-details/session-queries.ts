import { decodeSqlRows } from '../../adapters/sqlite-row-schema'
import { sessionNodeRowSchema, sessionRowSchema, sessionSummaryRowSchema } from './types'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_TITLE_SOURCES } from '@shared/session-title-source'
import { isAgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { Message } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { THINKING_LEVELS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import type { SessionContentRead, SessionDetailRead } from '../../ports/session-repository'
import { sessionAgentCallerBoundary } from '../../session-host/session-agent-run-ceiling'
import { sessionIdsForQuery } from '../sessions/hydration'
import { attachSessionLineage, loadSessionLineageRows } from '../sessions/session-list'
import { runStoreEffect } from '../store-runtime'
import { EMPTY_INDEX, MESSAGE_ENTRY_TYPE } from './constants'
import { discoveredPiEntryNodeIdPrefix } from './discovered-pi-entry-node-ids'
import { chatFolderPathColumn } from '../sessions/chat-folder-path-column'
import { namedWorktreeBranchColumn } from '../sessions/worktree-branch-column'
import { hydrateWaggleConfig, parseJsonValue } from './json'
import { nodeContentJsonColumn } from './node-content-column'
import { movedFromChat, movedFromChatColumns, movedFromChatJoin } from './session-moved-from-chat'
import { hydrateSessionDetailSliced, loadWindowedSessionDetail } from './session-detail-window'
import type { SessionRow, SessionSummaryRow } from './types'

/**
 * The detail-side summary shape, which carries `messageCount` and deliberately omits the
 * session-list fields (Workspace kind, worktree path, last-active ids).
 *
 * Named apart from `hydrateSessionSummary` in `store/sessions/hydration.ts` on purpose:
 * when both were called the same thing, a change intended for the session list was made
 * here instead. It typechecked, its own test passed, and the feature was simply missing
 * until the app was opened.
 */
function hydrateSessionDetailSummary(row: SessionSummaryRow) {
  return {
    id: SessionId(row.id),
    title: row.title,
    projectPath: row.project_path,
    messageCount: row.message_count,
    ...(row.archived === 1 ? { archived: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function sessionTitleSource(raw: string | null | undefined) {
  const titleSource = SESSION_TITLE_SOURCES.find((source) => source === raw)
  return titleSource ? { titleSource } : {}
}

function sessionThinkingLevel(raw: string | null) {
  const executionThinkingLevel = THINKING_LEVELS.find((level) => level === raw)
  return executionThinkingLevel ? { executionThinkingLevel } : {}
}

/** The Session row's fields that are left out when the row has no value for them. */
function optionalSessionRowFields(sessionRow: SessionRow) {
  const waggleConfig = hydrateWaggleConfig(parseJsonValue(sessionRow.waggle_config_json))
  return {
    ...(sessionRow.pi_session_file === null ? {} : { piSessionFile: sessionRow.pi_session_file }),
    ...(waggleConfig === undefined ? {} : { waggleConfig }),
    ...(sessionRow.archived === 1 ? { archived: true } : {}),
  }
}

function assembleSessionDetail(
  sessionRow: SessionRow,
  messages: Message[],
  position: SessionDetail['resumePosition'] | null,
) {
  const workspaceKind: WorkspaceKind =
    sessionRow.environment_mode === 'worktree' ? 'worktree' : 'local'
  const detail: SessionDetail = {
    id: SessionId(sessionRow.id),
    title: sessionRow.title,
    ...sessionTitleSource(sessionRow.title_source),
    projectPath: sessionRow.project_path,
    piSessionId: sessionRow.pi_session_id,
    messages,
    ...optionalSessionRowFields(sessionRow),
    createdAt: sessionRow.created_at,
    updatedAt: sessionRow.updated_at,
    workspaceKind,
    worktreePath: sessionRow.worktree_path,
    worktreeBaseRef: sessionRow.worktree_base_ref,
    worktreeStartFromOrigin: sessionRow.worktree_start_from_origin === 1,
    ...(isAgentAuthorizationMode(sessionRow.authorization_mode_override)
      ? { authorizationMode: sessionRow.authorization_mode_override }
      : {}),
    ...(sessionRow.execution_model_id
      ? { executionModel: SupportedModelId(sessionRow.execution_model_id) }
      : {}),
    ...sessionThinkingLevel(sessionRow.execution_thinking_level),
    ...(position ? { resumePosition: position } : {}),
    ...(sessionRow.pi_adopted === 1
      ? { piEntryNodeIdPrefix: discoveredPiEntryNodeIdPrefix(sessionRow.id) }
      : {}),
    ...(sessionRow.pi_cwd ? { piSessionCwd: sessionRow.pi_cwd } : {}),
    ...(sessionRow.chat_folder_path ? { chatFolderPath: sessionRow.chat_folder_path } : {}),
    ...(sessionRow.worktree_branch ? { worktreeBranch: sessionRow.worktree_branch } : {}),
    ...movedFromChat(sessionRow),
  }
  return detail
}

function isSessionDetail(session: SessionDetail | null) {
  return session !== null
}

function selectSessionRow(sql: SqlClient.SqlClient, id: SessionId) {
  return sql`
    SELECT
      sessions.id,
      sessions.pi_session_id,
      sessions.pi_session_file,
      sessions.project_path,
      sessions.title,
      sessions.title_source,
      sessions.archived,
      sessions.waggle_config_json,
      sessions.created_at,
      sessions.updated_at,
      sessions.last_active_node_id,
      sessions.last_active_branch_id,
      sessions.environment_mode,
      sessions.worktree_path,
      sessions.worktree_base_ref,
      sessions.worktree_start_from_origin,
      sessions.authorization_mode_override,
      json_extract(session_execution_profiles.profile_json, '$.modelId') AS execution_model_id,
      json_extract(session_execution_profiles.profile_json, '$.thinkingLevel')
        AS execution_thinking_level,
      EXISTS (SELECT 1 FROM pi_session_adoptions WHERE session_id = sessions.id) AS pi_adopted,
      (SELECT cwd FROM pi_session_adoptions WHERE session_id = sessions.id) AS pi_cwd,
      ${chatFolderPathColumn(sql)} AS chat_folder_path,
      ${namedWorktreeBranchColumn(sql)} AS worktree_branch,
      ${movedFromChatColumns(sql)}
    FROM sessions
    LEFT JOIN session_execution_profiles
      ON session_execution_profiles.session_id = sessions.id
    ${movedFromChatJoin(sql)}
    WHERE sessions.id = ${id}
    LIMIT 1
  `.pipe(Effect.flatMap(decodeSqlRows(sessionRowSchema, 'sessions')))
}

function selectSessionNodeRows(sql: SqlClient.SqlClient, id: SessionId, read?: SessionContentRead) {
  return sql`
    SELECT
      id,
      session_id,
      parent_id,
      pi_entry_type,
      kind,
      role,
      timestamp_ms,
      ${nodeContentJsonColumn(sql, read)},
      metadata_json,
      branch_hint_id,
      path_depth,
      created_order
    FROM session_nodes
    WHERE session_id = ${id}
    ORDER BY created_order ASC
  `.pipe(Effect.flatMap(decodeSqlRows(sessionNodeRowSchema, 'session_nodes')))
}

function summaryCountSql(
  sql: SqlClient.SqlClient,
  archived: number,
  limit: number | null,
  offset = 0,
) {
  return sql`
    SELECT
      s.id,
      s.title,
      s.project_path,
      s.archived,
      s.created_at,
      s.updated_at,
      (
        SELECT COUNT(*)
        FROM session_nodes sn
        WHERE sn.session_id = s.id
          AND sn.pi_entry_type = ${MESSAGE_ENTRY_TYPE}
      ) AS message_count
    FROM sessions s
    WHERE s.archived = ${archived}
    ORDER BY s.updated_at DESC
    LIMIT ${limit ?? -1}
    OFFSET ${offset}
  `.pipe(Effect.flatMap(decodeSqlRows(sessionSummaryRowSchema, 'sessions')))
}

export async function listSessionSummaries(limit?: number, offset = 0) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* summaryCountSql(sql, 0, limit ?? null, offset)
      return rows.map(hydrateSessionDetailSummary)
    }),
  )
}

export async function listArchivedSessions() {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* summaryCountSql(sql, 1, null)
      const sessions = rows.map(hydrateSessionDetailSummary)
      if (sessions.length === 0) return sessions
      return attachSessionLineage(
        sessions,
        yield* loadSessionLineageRows(sql, sessionIdsForQuery(sessions)),
      )
    }),
  )
}

export async function listSessionDetails(limit?: number, offset = 0) {
  const summaries = await listSessionSummaries(limit, offset)
  const sessions = await Promise.all(summaries.map((summary) => getSessionDetail(summary.id)))
  return sessions.filter(isSessionDetail)
}

export async function getSessionDetail(id: SessionId, read?: SessionDetailRead) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const sessionRows = yield* selectSessionRow(sql, id)
      const sessionRow = sessionRows[EMPTY_INDEX]
      if (!sessionRow) {
        return null
      }
      if (read?.cursor !== undefined) {
        return yield* loadWindowedSessionDetail({
          sql,
          sessionRow,
          read: { ...read, cursor: read.cursor },
          buildDetail: assembleSessionDetail,
          reloadSessionRow: () =>
            Effect.map(selectSessionRow(sql, id), (rows) => rows[EMPTY_INDEX] ?? null),
          selectFullNodeRows: (contentRead) => selectSessionNodeRows(sql, id, contentRead),
        })
      }
      const contentRead: SessionContentRead | undefined =
        read?.toolOutput === 'bounded' ? { toolOutput: 'bounded' } : undefined
      const nodeRows = yield* selectSessionNodeRows(sql, id, contentRead)
      return yield* hydrateSessionDetailSliced(sessionRow, nodeRows, assembleSessionDetail)
    }),
  )
}

export async function getSessionAuthorizationBoundary(id: SessionId) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{
        readonly execution_ceiling: 'yolo' | 'ask-for-approval'
        readonly grant_ceiling: 'yolo' | 'ask-for-approval' | null
        readonly grant_revoked_at: number | null
        readonly profile_ceiling: 'yolo' | 'ask-for-approval' | null
        readonly profile_revoked_at: number | null
      }>`
        SELECT
          execution.authorization_ceiling AS execution_ceiling,
          grants.authorization_ceiling AS grant_ceiling,
          grants.revoked_at AS grant_revoked_at,
          profiles.authorization_ceiling AS profile_ceiling,
          profiles.revoked_at AS profile_revoked_at
        FROM session_execution_profiles AS execution
        LEFT JOIN derived_child_management_grants AS grants
          ON grants.child_session_id = execution.session_id
        LEFT JOIN session_client_profiles AS profiles
          ON execution.authority_origin_caller_id = ${'profile:'} || profiles.id
        WHERE execution.session_id = ${id}
        LIMIT 1
      `
      return rows[0] ?? null
    }),
  )
}

export async function getSessionCallerAuthorizationBoundary(callerId: string) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      if (callerId.startsWith('profile:')) {
        const profileId = callerId.slice('profile:'.length)
        const rows = yield* sql<{
          readonly authorization_ceiling: 'yolo' | 'ask-for-approval'
          readonly revoked_at: number | null
        }>`
          SELECT authorization_ceiling, revoked_at
          FROM session_client_profiles WHERE id = ${profileId} LIMIT 1
        `
        const row = rows[0]
        return row
          ? { authorizationCeiling: row.authorization_ceiling, revoked: row.revoked_at !== null }
          : { authorizationCeiling: 'ask-for-approval' as const, revoked: true }
      }

      return (yield* sessionAgentCallerBoundary(sql, callerId)) ?? null
    }),
  )
}

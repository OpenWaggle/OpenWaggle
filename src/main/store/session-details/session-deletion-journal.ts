import { isMatching, P } from '@diegogbrisa/ts-match'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_NOT_ARCHIVED_MESSAGE } from '@shared/types/archived-items'
import { SessionId } from '@shared/types/brand'
import type { SessionDeleteOptions } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import { runStoreEffect } from '../store-runtime'
import { EMPTY_INDEX } from './constants'
import * as PiSessionDismissals from './pi-session-dismissals'
import {
  assertSessionDeletable,
  assertSessionHasNoForks,
  assertSessionHasNoWorkers,
  assertSessionWorktreeNotChanging,
} from './session-deletion-preflight'
import { deleteSessionRow, deleteWorkspaceOfDeletedSession } from './session-row-deletion'

export type SessionDeletionPhase =
  | 'prepared'
  | 'durable-delete-complete'
  | 'checkpoint-ref-cleanup-pending'
  | 'external-cleanup-complete'
  | 'pi-file-cleanup-pending'
  | 'pi-file-cleanup-complete'

export interface SessionDeletionRecord {
  readonly phase: SessionDeletionPhase
  readonly resumed: boolean
  readonly piSessionFile: string | null
  readonly stagedPiSessionFile: string | null
  readonly projectPath: string | null
  readonly worktreeProjectPath: string | null
  readonly worktreePath: string | null
  readonly checkpointRefs: readonly SessionDeletionCheckpointRef[]
  /**
   * The Chat folder the Session owns, by Workspace id, whatever it works in now (ADR 0076). It
   * moves to the Trash once the Session is gone; a Session working in a folder it does not own
   * has none.
   */
  readonly chatFolderWorkspaceId: string | null
  /**
   * The managed worktree folder kept because the Session's project folder no longer exists
   * (#634), recorded before its Workspace is forgotten, so it is named whenever the deletion ends.
   */
  readonly keptWorktreePath: string | null
}

export interface SessionDeletionCheckpointRef {
  readonly name: string
  readonly objectId: string
}

function checkpointRefs(raw: string | null) {
  if (!raw) return [] satisfies readonly SessionDeletionCheckpointRef[]
  const parsed: unknown = JSON.parse(raw)
  if (!isMatching(P.array({ name: P.string, objectId: P.string }), parsed)) {
    throw new Error('Session deletion journal contains invalid checkpoint refs.')
  }
  return parsed
}

interface SessionDeletionRow {
  readonly phase: SessionDeletionPhase
  readonly pi_session_file: string | null
  readonly staged_pi_session_file: string | null
  readonly project_path: string | null
  readonly worktree_project_path: string | null
  readonly worktree_path: string | null
  readonly checkpoint_refs_json: string | null
  readonly chat_folder_workspace_id: string | null
  readonly kept_worktree_path: string | null
}

function deletionRecord(row: SessionDeletionRow, resumed: boolean) {
  const record: SessionDeletionRecord = {
    phase: row.phase,
    resumed,
    piSessionFile: row.pi_session_file,
    stagedPiSessionFile: row.staged_pi_session_file,
    projectPath: row.project_path,
    worktreeProjectPath: row.worktree_project_path,
    worktreePath: row.worktree_path,
    checkpointRefs: checkpointRefs(row.checkpoint_refs_json),
    chatFolderWorkspaceId: row.chat_folder_workspace_id,
    keptWorktreePath: row.kept_worktree_path,
  }
  return record
}

function readDeletion(sql: SqlClient.SqlClient, id: SessionId) {
  return sql<SessionDeletionRow>`
    SELECT phase, pi_session_file, staged_pi_session_file, project_path,
           worktree_project_path, worktree_path, checkpoint_refs_json, chat_folder_workspace_id,
           kept_worktree_path
    FROM session_deletion_operations WHERE session_id = ${id} LIMIT 1
  `
}

export async function getSessionDeletion(id: SessionId) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* readDeletion(sql, id)
      return rows[EMPTY_INDEX] ? deletionRecord(rows[EMPTY_INDEX], true) : null
    }),
  )
}

/**
 * The delete from Settings > Archived items keeps a session restored since it was selected. This
 * check runs in the transaction that journals the deletion, so a restore either commits before it
 * (the session is kept) or is refused by the removal fence while the delete proceeds.
 */
function assertSessionArchived(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly archived: number }>`
      SELECT archived FROM sessions WHERE id = ${id} LIMIT 1
    `
    if (rows[EMPTY_INDEX]?.archived !== 1) throw new Error(SESSION_NOT_ARCHIVED_MESSAGE)
  })
}

/**
 * Journals a Session's deletion; see `journaledPiSessionFile` for a discovered Pi file.
 * `transcriptFile` stands in for a Pi file the Session never recorded, for cleanup to find. A
 * managed worktree that is still pending has no folder the Host recorded as made, so the journal
 * names no worktree for the cleanup to remove (`deleteWorkspaceOfDeletedSession` says what is
 * left when a first send had made one).
 */
export async function prepareSessionDeletion(
  id: SessionId,
  transcriptFile?: string | null,
  options: SessionDeleteOptions = {},
) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const existing = yield* readDeletion(sql, id)
          if (existing[EMPTY_INDEX]) return deletionRecord(existing[EMPTY_INDEX], true)
          yield* assertSessionDeletable(sql, id)
          const sessions = yield* sql<{
            readonly project_path: string | null
            readonly pi_session_file: string | null
            readonly worktree_project_path: string | null
            readonly worktree_path: string | null
            readonly chat_folder_workspace_id: string | null
          }>`
            SELECT sessions.project_path, sessions.pi_session_file,
                   COALESCE(workspaces.project_path, sessions.project_path) AS worktree_project_path,
                   CASE WHEN workspaces.kind = 'managed-worktree'
                             AND workspaces.lifecycle_state = 'pending' THEN NULL
                        WHEN workspaces.kind = 'managed-worktree' THEN workspaces.working_path
                        ELSE sessions.worktree_path END AS worktree_path,
                   (SELECT workspace_id FROM session_chat_folders
                    WHERE session_chat_folders.session_id = sessions.id) AS chat_folder_workspace_id
            FROM sessions
            LEFT JOIN session_workspace_bindings AS bindings ON bindings.session_id = sessions.id
            LEFT JOIN workspace_resources AS workspaces ON workspaces.id = bindings.workspace_id
            WHERE sessions.id = ${id}
            LIMIT 1
          `
          const session = sessions[EMPTY_INDEX]
          if (!session) throw new Error(`Session ${id} does not exist.`)
          if (options.requireArchived) yield* assertSessionArchived(sql, id)
          const now = Date.now()
          const piSessionFile = yield* PiSessionDismissals.journaledPiSessionFile(sql, {
            id,
            piSessionFile: session.pi_session_file ?? transcriptFile ?? null,
            removingProject: options.removingProject === true,
            now,
          })
          yield* sql`
            INSERT INTO session_deletion_operations (
              session_id, phase, project_path, worktree_project_path, worktree_path,
              pi_session_file, chat_folder_workspace_id, created_at, updated_at
            ) VALUES (
              ${id}, ${'prepared'}, ${session.project_path}, ${session.worktree_project_path},
              ${session.worktree_path}, ${piSessionFile}, ${session.chat_folder_workspace_id},
              ${now}, ${now}
            )
          `
          return {
            phase: 'prepared',
            resumed: false,
            piSessionFile,
            stagedPiSessionFile: null,
            projectPath: session.project_path,
            worktreeProjectPath: session.worktree_project_path,
            worktreePath: session.worktree_path,
            checkpointRefs: [],
            chatFolderWorkspaceId: session.chat_folder_workspace_id,
            keptWorktreePath: null,
          } as const
        }),
      )
    }),
  )
}

export async function commitSessionDeletion(id: SessionId) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* assertSessionHasNoForks(sql, id)
          yield* assertSessionHasNoWorkers(sql, id)
          yield* assertSessionWorktreeNotChanging(sql, id)
          const bindings = yield* sql<{ readonly workspace_id: string }>`
            SELECT workspace_id FROM session_workspace_bindings WHERE session_id = ${id} LIMIT 1
          `
          yield* deleteSessionRow(sql, id)
          const workspaceId = bindings[EMPTY_INDEX]?.workspace_id
          // Other managed Workspaces remain discoverable until filesystem cleanup succeeds.
          const unusedHandoffSeeds = workspaceId
            ? yield* deleteWorkspaceOfDeletedSession(sql, workspaceId)
            : []
          yield* sql`
            UPDATE session_deletion_operations
            SET phase = ${'durable-delete-complete'}, updated_at = ${Date.now()}
            WHERE session_id = ${id} AND phase = ${'prepared'}
          `
          const rows = yield* readDeletion(sql, id)
          const row = rows[EMPTY_INDEX]
          if (!row) throw new Error(`Session deletion journal disappeared for ${id}.`)
          return { ...deletionRecord(row, true), unusedHandoffSeeds }
        }),
      )
    }),
  )
}

export async function prepareSessionCheckpointRefCleanup(
  id: SessionId,
  refs: readonly SessionDeletionCheckpointRef[],
) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        UPDATE session_deletion_operations
        SET phase = ${'checkpoint-ref-cleanup-pending'},
            checkpoint_refs_json = ${JSON.stringify(refs)}, updated_at = ${Date.now()}
        WHERE session_id = ${id} AND phase = ${'durable-delete-complete'}
      `
    }),
  )
}

export async function prepareSessionPiFileCleanup(id: SessionId, piSessionFile: string | null) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const stagedPiSessionFile = yield* PiSessionDismissals.stagedPiSessionFile(sql, piSessionFile)
      yield* sql`
        UPDATE session_deletion_operations
        SET phase = ${'pi-file-cleanup-pending'}, pi_session_file = ${piSessionFile},
            staged_pi_session_file = ${stagedPiSessionFile}, updated_at = ${Date.now()}
        WHERE session_id = ${id} AND phase = ${'external-cleanup-complete'}
      `
      const rows = yield* readDeletion(sql, id)
      const row = rows[EMPTY_INDEX]
      if (!row) throw new Error(`Session deletion journal disappeared for ${id}.`)
      return deletionRecord(row, true)
    }),
  )
}

export async function markSessionPiFileCleanupComplete(id: SessionId) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        UPDATE session_deletion_operations
        SET phase = ${'pi-file-cleanup-complete'}, updated_at = ${Date.now()}
        WHERE session_id = ${id} AND phase = ${'pi-file-cleanup-pending'}
      `
    }),
  )
}

export async function markSessionDeletionExternalCleanupComplete(id: SessionId) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        UPDATE session_deletion_operations
        SET phase = ${'external-cleanup-complete'}, updated_at = ${Date.now()}
        WHERE session_id = ${id}
      `
    }),
  )
}

export async function abandonSessionDeletion(id: SessionId) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* PiSessionDismissals.abandonSessionDeletionWithSql(sql, id)
    }),
  )
}

export async function listPendingSessionDeletions() {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly session_id: string }>`
        SELECT session_id FROM session_deletion_operations ORDER BY created_at, session_id
      `
      return rows.map((row) => SessionId(row.session_id))
    }),
  )
}

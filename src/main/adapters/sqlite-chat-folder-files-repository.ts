import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChatFolderFilesRepository } from '../ports/chat-folder-files-repository'

interface ChatFolderRow {
  readonly id: string
  readonly working_path: string
  readonly working_here: number
}

/**
 * The `chat-folder` Workspace the Session is bound to, else the one it owns through
 * `session_chat_folders` (ADR 0076).
 */
function sessionChatFolder(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<ChatFolderRow>`
    SELECT resources.id, resources.working_path, 1 AS working_here
    FROM session_workspace_bindings AS bindings
    JOIN workspace_resources AS resources ON resources.id = bindings.workspace_id
    WHERE bindings.session_id = ${sessionId} AND resources.kind = ${'chat-folder'}
    UNION ALL
    SELECT resources.id, resources.working_path, 0 AS working_here
    FROM session_chat_folders AS owners
    JOIN workspace_resources AS resources ON resources.id = owners.workspace_id
    WHERE owners.session_id = ${sessionId}
    ORDER BY working_here DESC
    LIMIT 1
  `.pipe(Effect.map((rows) => rows[0] ?? null))
}

function findForSession(sql: SqlClient.SqlClient, sessionId: string) {
  return Effect.gen(function* () {
    const folder = yield* sessionChatFolder(sql, sessionId)
    if (folder === null) return null
    const attached = yield* sql<{ readonly file_name: string }>`
      SELECT file_name FROM chat_folder_attachments
      WHERE workspace_id = ${folder.id}
      ORDER BY created_at, file_name
    `
    return {
      path: folder.working_path,
      workingHere: folder.working_here === 1,
      attachedFileNames: attached.map((row) => row.file_name),
    }
  }).pipe(Effect.mapError((cause) => new Error('Failed to read the Chat folder.', { cause })))
}

export const SqliteChatFolderFilesRepositoryLive = Layer.effect(
  ChatFolderFilesRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return ChatFolderFilesRepository.of({
      findForSession: (sessionId) => findForSession(sql, sessionId),
    })
  }),
)

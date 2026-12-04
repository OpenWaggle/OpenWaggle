import type * as SqlClient from 'effect/sql/SqlClient'

/**
 * The Chat folder `sessions.id` is bound to, or null for a Session in a project. A Session is a
 * Chat while its current Workspace binding is a Chat folder (ADR 0075); owning that folder is
 * recorded apart, in `session_chat_folders`.
 */
export function chatFolderPathColumn(sql: SqlClient.SqlClient) {
  return sql.literal(`(
    SELECT chat_workspaces.working_path
    FROM session_workspace_bindings AS chat_bindings
    JOIN workspace_resources AS chat_workspaces ON chat_workspaces.id = chat_bindings.workspace_id
    WHERE chat_bindings.session_id = sessions.id AND chat_workspaces.kind = 'chat-folder'
  )`)
}

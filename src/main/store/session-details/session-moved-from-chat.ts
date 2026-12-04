import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionMovedFromChat } from '@shared/types/session-moved-from-chat'
import type { SessionRow } from './types'

/**
 * The columns of a Session's move from Chats to a project (ADR 0075), with the Chat folder it
 * owns, which `session_chat_folders` keeps apart from where it works now. Needs
 * {@link movedFromChatJoin} in the same query.
 */
export function movedFromChatColumns(sql: SqlClient.SqlClient) {
  return sql.literal(`
    session_project_moves.project_path AS moved_to_project_path,
    session_project_moves.moved_at AS moved_at,
    session_project_moves.after_node_created_order AS moved_after_node_created_order,
    (
      SELECT owned_workspaces.working_path
      FROM session_chat_folders AS ownership
      JOIN workspace_resources AS owned_workspaces ON owned_workspaces.id = ownership.workspace_id
      WHERE ownership.session_id = sessions.id
    ) AS owned_chat_folder_path`)
}

export function movedFromChatJoin(sql: SqlClient.SqlClient) {
  return sql.literal(
    'LEFT JOIN session_project_moves ON session_project_moves.session_id = sessions.id',
  )
}

/** The Session's move from Chats, when it moved and still owns its Chat folder. */
export function movedFromChat(row: SessionRow) {
  const projectPath = row.moved_to_project_path
  const chatFolderPath = row.owned_chat_folder_path
  const movedAt = row.moved_at
  if (!projectPath || !chatFolderPath || movedAt === null || movedAt === undefined) return {}
  const afterNodeCreatedOrder = row.moved_after_node_created_order
  const moved: SessionMovedFromChat = {
    chatFolderPath,
    projectPath,
    movedAt,
    ...(afterNodeCreatedOrder === null || afterNodeCreatedOrder === undefined
      ? {}
      : { afterNodeCreatedOrder }),
  }
  return { movedFromChat: moved }
}

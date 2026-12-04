/**
 * A Chat the person moved to a project (ADR 0075), one row per Session since a move happens once.
 * The Session's own row and Workspace binding say where it works now; this row keeps what the move
 * itself was: the project, when, and the transcript position it follows (`after_node_created_order`,
 * the newest `session_nodes.created_order` then, null for a Chat with no transcript yet). The Chat
 * folder the Session still owns stays in `session_chat_folders`.
 */
export const SESSION_PROJECT_MOVE_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_project_moves (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_path TEXT NOT NULL,
    moved_at INTEGER NOT NULL,
    after_node_created_order INTEGER
  )
  `,
] as const

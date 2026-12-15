import type * as SqlClient from 'effect/sql/SqlClient'

/**
 * A search's `chats: true` keeps only Chats and their Workers (ADR 0076): Sessions with no
 * project bound to a Chat folder. The statement must name its Session row `sessions`. Without the
 * filter it adds nothing, so a query that does not ask for it keeps its plan.
 */
export function chatSessionsFilter(sql: SqlClient.SqlClient, chats: boolean | undefined) {
  if (chats !== true) return sql`1 = 1`
  return sql`(sessions.project_path IS NULL AND EXISTS (
    SELECT 1 FROM session_workspace_bindings AS chat_binding
    JOIN workspace_resources AS chat_workspace ON chat_workspace.id = chat_binding.workspace_id
    WHERE chat_binding.session_id = sessions.id AND chat_workspace.kind = ${'chat-folder'}
  ))`
}

/** Whether a search narrows the catalog, so its SQL must join each Session's row. */
export function narrowsSessionCatalog(query: {
  readonly projectPath?: string
  readonly workingPath?: string
  readonly chats?: true
}) {
  return Boolean(query.projectPath || query.workingPath || query.chats)
}

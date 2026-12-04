import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { SessionLifecycleRepositoryShape } from '../ports/session-lifecycle-repository'
import type { LifecycleWorkspaceRow } from './sqlite-session-lifecycle-support'

type ExecuteInput = Parameters<SessionLifecycleRepositoryShape['execute']>[0]

/**
 * The Chat that creates a Chat folder owns it, apart from the binding that says where a Session
 * works now: a Chat moved to a project keeps its folder, and Workers sharing it own none (ADR 0075).
 */
export function recordChatFolderOwnership(
  sql: SqlClient.SqlClient,
  input: ExecuteInput,
  workspace: LifecycleWorkspaceRow,
) {
  if (workspace.kind !== 'chat-folder' || input.request.command.operation !== 'create') {
    return Effect.void
  }
  return sql`
    INSERT INTO session_chat_folders (session_id, workspace_id, created_at)
    VALUES (${input.session.sessionId}, ${workspace.id}, ${input.now})
  `.pipe(Effect.asVoid)
}

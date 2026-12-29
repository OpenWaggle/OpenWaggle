import { SESSION_WORKTREE_BRANCH_PREFIX } from '@shared/utils/worktree'
import type * as SqlClient from 'effect/sql/SqlClient'

/**
 * The Chat folder `sessions.id` is bound to, or null for a Session in a project. A Session is a
 * Chat while its current Workspace binding is a Chat folder (ADR 0076); owning that folder is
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

/**
 * The named branch of `sessions.id`'s managed worktree (for example `pr-8-patch` from "Work on
 * this"), or null when the Session has no managed worktree or still carries its auto-generated
 * born branch `ow/session-<workspaceId>`.
 */
export function namedWorktreeBranchColumn(sql: SqlClient.SqlClient) {
  return sql.literal(`(
    SELECT worktree_workspaces.worktree_branch
    FROM session_workspace_bindings AS worktree_bindings
    JOIN workspace_resources AS worktree_workspaces
      ON worktree_workspaces.id = worktree_bindings.workspace_id
    WHERE worktree_bindings.session_id = sessions.id
      AND worktree_workspaces.kind = 'managed-worktree'
      AND worktree_workspaces.worktree_branch IS NOT NULL
      AND worktree_workspaces.worktree_branch <> '${SESSION_WORKTREE_BRANCH_PREFIX}' || worktree_workspaces.id
  )`)
}

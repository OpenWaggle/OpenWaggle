import type { GitWorktreeInfo, GitWorktreeListResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { listWorktrees } from '../services/git/git-host-operations'

interface ReadyManagedWorktreeRow {
  readonly id: string
  readonly working_path: string
  readonly last_used_at: number | null
}

const EMPTY_ROWS: readonly ReadyManagedWorktreeRow[] = []

function normalizeWorktreePath(value: string) {
  return value.replace(/\\/gu, '/').replace(/\/+$/u, '')
}

/**
 * Lists Git worktrees for `projectPath` and attaches OpenWaggle's managed `workspaceId` and
 * `lastUsedAt` recency timestamp onto ready managed worktrees so the composer can offer
 * "Previous worktree" and existing-worktree reuse without a new IPC channel.
 */
export function listWorktreesWithWorkspaceMetadata(projectPath: string) {
  return Effect.gen(function* () {
    const listed = yield* listWorktrees(projectPath)
    const sqlOption = yield* Effect.serviceOption(SqlClient.SqlClient)
    if (sqlOption._tag !== 'Some') return listed

    const rows = yield* sqlOption.value<ReadyManagedWorktreeRow>`
      SELECT
        resources.id,
        resources.working_path,
        MAX(COALESCE(sessions.updated_at, resources.updated_at)) AS last_used_at
      FROM workspace_resources AS resources
      LEFT JOIN session_workspace_bindings AS bindings
        ON bindings.workspace_id = resources.id
      LEFT JOIN sessions
        ON sessions.id = bindings.session_id
      WHERE resources.kind = ${'managed-worktree'}
        AND resources.lifecycle_state = ${'ready'}
      GROUP BY resources.id
    `.pipe(Effect.orElseSucceed(() => EMPTY_ROWS))

    if (rows.length === 0) return listed

    const byPath = new Map(
      rows.map((row) => [
        normalizeWorktreePath(row.working_path),
        { id: row.id, lastUsedAt: row.last_used_at ?? 0 },
      ]),
    )
    const enriched: GitWorktreeInfo[] = listed.worktrees.map((worktree) => {
      if (worktree.isMain) return worktree
      const match = byPath.get(normalizeWorktreePath(worktree.path))
      if (!match) return worktree
      return { ...worktree, workspaceId: match.id, lastUsedAt: match.lastUsedAt }
    })
    return { worktrees: enriched } satisfies GitWorktreeListResult
  })
}

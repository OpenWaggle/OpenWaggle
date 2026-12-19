import type { AppMigration } from './database-migrations'
import { KEPT_WORKTREE_DELETION_MIGRATION_ID } from './session-host-schema-identity'

/**
 * A Session's deletion journals the managed worktree it kept because the Session's project folder
 * no longer exists (#634). The path is recorded before its Workspace is forgotten, so a deletion
 * that fails or stops after that step still names the folder when it finishes.
 */
export const KEPT_WORKTREE_DELETION_MIGRATION = {
  id: KEPT_WORKTREE_DELETION_MIGRATION_ID,
  name: 'kept-worktree-deletion',
  // A fresh target schema already has the column.
  skipIfColumns: { table: 'session_deletion_operations', columns: ['kept_worktree_path'] },
  statements: ['ALTER TABLE session_deletion_operations ADD COLUMN kept_worktree_path TEXT'],
} satisfies AppMigration

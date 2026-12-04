import type { AppMigration } from './database-migrations'
import { CHAT_FOLDER_DELETION_MIGRATION_ID } from './session-host-schema-identity'

/**
 * A Session's deletion journals the Chat folder it owns (ADR 0076). Ownership is recorded in
 * `session_chat_folders`, which goes with the Session row, so the folder that is moved to the
 * Trash afterwards, or after a crash, is read from the journal instead.
 */
export const CHAT_FOLDER_DELETION_MIGRATION = {
  id: CHAT_FOLDER_DELETION_MIGRATION_ID,
  name: 'chat-folder-deletion',
  // A fresh target schema already has the column.
  skipIfColumns: { table: 'session_deletion_operations', columns: ['chat_folder_workspace_id'] },
  statements: ['ALTER TABLE session_deletion_operations ADD COLUMN chat_folder_workspace_id TEXT'],
} satisfies AppMigration

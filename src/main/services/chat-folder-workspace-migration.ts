import type { AppMigration } from './database-migrations'
import { QUEUE_WORKSPACE_ACTION_HISTORY_CLEANUP_TRIGGER } from './project-action-migration'
import { SESSION_AUTHORITY_REVISION_SCHEMA_STATEMENTS } from './session-authority-revision-schema'
import { CHAT_FOLDER_WORKSPACE_MIGRATION_ID } from './session-host-schema-identity'
import {
  SESSION_CHAT_FOLDER_SCHEMA_STATEMENTS,
  WORKSPACE_RESOURCE_INDEX_STATEMENTS,
  workspaceResourcesTableStatement,
} from './session-host-workspace-schema'

const REBUILT_TABLE = 'workspace_resources_with_chat_folders'

const WORKSPACE_RESOURCE_COLUMNS = `
  id, project_path, kind, working_path, lifecycle_state, worktree_branch, worktree_base_ref,
  handoff_seed_ref, handoff_seed_base_ref, handoff_seed_state, worktree_start_from_origin,
  created_at, updated_at`

/**
 * A Chat folder is a third kind of Workspace resource, and it belongs to no project (ADR 0076):
 * `workspace_resources` accepts the `chat-folder` kind with no `project_path`, and
 * `session_chat_folders` records which Session owns each Chat folder, apart from the binding that
 * says where a Session works now.
 *
 * SQLite cannot change a CHECK or NOT NULL constraint in place, so the table is rebuilt with
 * foreign keys off (`withForeignKeysOff`): dropping it with them on would cascade into the
 * Workspace preparation and action history that refer to it. Dropping the table drops its own
 * indexes and triggers, which are created again.
 */
export const CHAT_FOLDER_WORKSPACE_MIGRATION = {
  id: CHAT_FOLDER_WORKSPACE_MIGRATION_ID,
  name: 'chat-folder-workspaces',
  withForeignKeysOff: { rebuiltTable: 'workspace_resources' },
  statements: [
    workspaceResourcesTableStatement(REBUILT_TABLE),
    `INSERT INTO ${REBUILT_TABLE} (${WORKSPACE_RESOURCE_COLUMNS})
     SELECT ${WORKSPACE_RESOURCE_COLUMNS} FROM workspace_resources`,
    'DROP TABLE workspace_resources',
    `ALTER TABLE ${REBUILT_TABLE} RENAME TO workspace_resources`,
    ...WORKSPACE_RESOURCE_INDEX_STATEMENTS,
    ...SESSION_AUTHORITY_REVISION_SCHEMA_STATEMENTS.filter((statement) =>
      statement.includes(' ON workspace_resources'),
    ),
    QUEUE_WORKSPACE_ACTION_HISTORY_CLEANUP_TRIGGER,
    ...SESSION_CHAT_FOLDER_SCHEMA_STATEMENTS.map((statement) =>
      statement.replace(/^\s*CREATE (TABLE|INDEX) /, 'CREATE $1 IF NOT EXISTS '),
    ),
  ],
} satisfies AppMigration

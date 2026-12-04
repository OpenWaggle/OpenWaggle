import type { AppMigration } from './database-migrations'
import { SESSION_PROJECT_MOVE_MIGRATION_ID } from './session-host-schema-identity'
import { SESSION_PROJECT_MOVE_SCHEMA_STATEMENTS } from './session-host-project-move-schema'

/** Records the Chats the person moved to a project (ADR 0075); a fresh target schema has it. */
export const SESSION_PROJECT_MOVE_MIGRATION = {
  id: SESSION_PROJECT_MOVE_MIGRATION_ID,
  name: 'session-project-moves',
  statements: SESSION_PROJECT_MOVE_SCHEMA_STATEMENTS.map((statement) =>
    statement.replace(/^\s*CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS '),
  ),
} satisfies AppMigration

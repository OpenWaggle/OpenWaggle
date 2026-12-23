import type { AppMigration } from './database-migrations'
import { SESSION_CHANGE_REQUEST_WATCH_SCHEMA_STATEMENTS } from './session-host-change-request-watch-schema'
import { CHANGE_REQUEST_WATCH_MIGRATION_ID } from './session-host-schema-identity'

/**
 * Change request watches (glossary: Change request watch). `IF NOT EXISTS`, as a fresh target
 * schema already has both tables and their indexes.
 */
export const CHANGE_REQUEST_WATCH_MIGRATION = {
  id: CHANGE_REQUEST_WATCH_MIGRATION_ID,
  name: 'session-change-request-watches',
  statements: SESSION_CHANGE_REQUEST_WATCH_SCHEMA_STATEMENTS.map((statement) =>
    statement.replace(/^\s*CREATE (TABLE|INDEX) /u, 'CREATE $1 IF NOT EXISTS '),
  ),
} satisfies AppMigration

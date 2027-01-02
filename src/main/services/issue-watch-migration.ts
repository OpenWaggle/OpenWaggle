import type { AppMigration } from './database-migrations'
import { SESSION_ISSUE_WATCH_SCHEMA_STATEMENTS } from './session-host-issue-watch-schema'
import { ISSUE_WATCH_MIGRATION_ID } from './session-host-schema-identity'

/**
 * Migration 108: `session_issue_watches`, the watch a Session keeps on a Linked issue (#702).
 * `IF NOT EXISTS`, as a fresh target schema already has the table and its index.
 */
export const ISSUE_WATCH_MIGRATION = {
  id: ISSUE_WATCH_MIGRATION_ID,
  name: 'session-issue-watches',
  statements: SESSION_ISSUE_WATCH_SCHEMA_STATEMENTS.map((statement) =>
    statement.replace(/^\s*CREATE (TABLE|INDEX) /u, 'CREATE $1 IF NOT EXISTS '),
  ),
} satisfies AppMigration

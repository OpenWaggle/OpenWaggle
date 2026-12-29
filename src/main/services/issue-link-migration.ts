import type { AppMigration } from './database-migrations'
import { SESSION_ISSUE_LINK_SCHEMA_STATEMENTS } from './session-host-issue-link-schema'
import { ISSUE_LINK_MIGRATION_ID } from './session-host-schema-identity'

const CREATE_ISSUE_LINK_SCHEMA_STATEMENTS = SESSION_ISSUE_LINK_SCHEMA_STATEMENTS.map((statement) =>
  statement.replace(/^\s*CREATE (TABLE|INDEX) /u, 'CREATE $1 IF NOT EXISTS '),
)

/** Migration 107: creates `session_issue_links` for many-to-many Session <-> Issue links. */
export const ISSUE_LINK_MIGRATION = {
  id: ISSUE_LINK_MIGRATION_ID,
  name: 'session-issue-links',
  statements: CREATE_ISSUE_LINK_SCHEMA_STATEMENTS,
} satisfies AppMigration

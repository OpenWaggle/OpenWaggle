import type { AppMigration } from './database-migrations'
import { CHANGE_REQUEST_REVIEW_DRAFT_SCHEMA_STATEMENTS } from './session-host-change-request-review-draft-schema'
import { CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION_ID } from './session-host-schema-identity'

/**
 * Review drafts (issue #702 story 41). `IF NOT EXISTS`, as a fresh target schema already has both
 * tables and their index.
 */
export const CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION = {
  id: CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION_ID,
  name: 'change-request-review-drafts',
  statements: CHANGE_REQUEST_REVIEW_DRAFT_SCHEMA_STATEMENTS.map((statement) =>
    statement.replace(/^\s*CREATE (TABLE|INDEX) /u, 'CREATE $1 IF NOT EXISTS '),
  ),
} satisfies AppMigration

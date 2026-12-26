import type { AppMigration } from './database-migrations'
import { CHANGE_REQUEST_REVIEW_DRAFT_SCHEMA_STATEMENTS } from './session-host-change-request-review-draft-schema'
import { CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION_ID } from './session-host-schema-identity'

/** A target-schema statement that leaves a table or index already there as it is. */
export function ifNotExists(statement: string) {
  return statement.replace(/^\s*CREATE (TABLE|(?:UNIQUE )?INDEX) /u, 'CREATE $1 IF NOT EXISTS ')
}

/**
 * Review drafts (issue #702 story 41). `IF NOT EXISTS`, as a fresh target schema already has both
 * tables and their index.
 */
export const CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION = {
  id: CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION_ID,
  name: 'change-request-review-drafts',
  statements: CHANGE_REQUEST_REVIEW_DRAFT_SCHEMA_STATEMENTS.map(ifNotExists),
} satisfies AppMigration

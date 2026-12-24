import type { AppMigration } from './database-migrations'
import { PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION_ID } from './session-host-schema-identity'

/**
 * What a Parallel Waggle group's Sessions are held to (ADR 0106): the Authorization ceiling, and
 * the capabilities, scope and working directory of the caller that started it. A group started by
 * an MCP profile, a CLI profile or an agent records them, so every Session the Host makes or messages for the group
 * later, a launch the sweep repeats, an automatic Fusion, a retry, is made as `hive launch` makes
 * it for the same caller. `NULL` is a group the person started: nothing narrows its Sessions, as
 * before the columns existed. SQLite has no `ADD COLUMN IF NOT EXISTS`, and the ledger guards
 * this id only.
 */
export const PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION = {
  id: PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION_ID,
  name: 'parallel-waggle-group-ceiling',
  statements: [
    `ALTER TABLE parallel_waggle_groups ADD COLUMN authorization_ceiling TEXT
      CHECK (authorization_ceiling IS NULL OR authorization_ceiling IN ('yolo', 'ask-for-approval'))`,
    `ALTER TABLE parallel_waggle_groups ADD COLUMN authority_json TEXT`,
  ],
} satisfies AppMigration

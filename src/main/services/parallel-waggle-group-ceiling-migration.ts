import type { AppMigration } from './database-migrations'
import { PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION_ID } from './session-host-schema-identity'

/**
 * The Authorization ceiling a Parallel Waggle group's Sessions are held to (ADR 0106). A group
 * started by a caller whose ceiling is `ask-for-approval` (an MCP owner, a CLI profile, an agent)
 * records it, so every Session the Host makes or messages for the group later, a launch the sweep
 * repeats, an automatic Fusion, a retry, runs under it too. `NULL` is a group the person started:
 * nothing narrows its Sessions, as before the column existed. SQLite has no
 * `ADD COLUMN IF NOT EXISTS`, and the ledger guards this id only.
 */
export const PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION = {
  id: PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION_ID,
  name: 'parallel-waggle-group-ceiling',
  statements: [
    `ALTER TABLE parallel_waggle_groups ADD COLUMN authorization_ceiling TEXT
      CHECK (authorization_ceiling IS NULL OR authorization_ceiling IN ('yolo', 'ask-for-approval'))`,
  ],
} satisfies AppMigration

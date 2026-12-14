import type { AppMigration } from './database-migrations'
import {
  ORCHESTRATION_UPDATE_INDEX_STATEMENTS,
  orchestrationUpdatesTableStatement,
} from './session-host-orchestration-schema'
import { ORCHESTRATION_UPDATE_HISTORY_MIGRATION_ID } from './session-host-schema-identity'

const REBUILT_TABLE = 'session_orchestration_updates_history'

const COPIED_COLUMNS = `
  id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, summary, status,
  delivered_run_id, delivered_item_id, created_at, delivered_at, trigger_caller_id`

/**
 * Every orchestration update is its own entry (ADR 0030, amended 2026-12-14). The table's
 * `(delegation_id, source_run_id, state)` key kept one row per Worker Run and state, so a second
 * update of that Run in that state (a submission, then the Run's end-of-turn reply) replaced the
 * first before its parent read it. The rebuild drops the key and adds what each update is
 * (`kind`), the submission it names (`submission_revision`) and whether it may wake its parent
 * (`may_wake`). Rows from before keep no kind, and may wake as they could when they were written.
 *
 * Rows are copied in their old order, so `listPending`'s `created_at, rowid` order keeps
 * reading them oldest first. SQLite cannot drop a table constraint in place. No table refers to this one, but the rebuild
 * runs with foreign keys off as every rebuild does, and its indexes are created again.
 */
export const ORCHESTRATION_UPDATE_HISTORY_MIGRATION = {
  id: ORCHESTRATION_UPDATE_HISTORY_MIGRATION_ID,
  name: 'orchestration-update-history',
  // A fresh target schema already has the new shape.
  skipIfColumns: { table: 'session_orchestration_updates', columns: ['kind'] },
  withForeignKeysOff: { rebuiltTable: 'session_orchestration_updates' },
  statements: [
    orchestrationUpdatesTableStatement(REBUILT_TABLE),
    `INSERT INTO ${REBUILT_TABLE} (${COPIED_COLUMNS})
     SELECT ${COPIED_COLUMNS} FROM session_orchestration_updates ORDER BY rowid`,
    'DROP TABLE session_orchestration_updates',
    `ALTER TABLE ${REBUILT_TABLE} RENAME TO session_orchestration_updates`,
    ...ORCHESTRATION_UPDATE_INDEX_STATEMENTS,
  ],
} satisfies AppMigration

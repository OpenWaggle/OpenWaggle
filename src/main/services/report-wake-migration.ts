import type { AppMigration } from './database-migrations'
import { REPORT_WAKE_MIGRATION_ID } from './session-host-schema-identity'

/**
 * Whether a report requests an immediate Hive wake on an idle parent or Queen, even while its
 * sender's Run is still active (ADR 0030, amended 2026-12-21): set to `1` when the sender passes
 * `wake: true` or `requestReply: true`. Reports written before this migration keep `0`, so
 * historical pending reports never wake an idle parent on upgrade.
 */
export const REPORT_WAKE_MIGRATION = {
  id: REPORT_WAKE_MIGRATION_ID,
  name: 'report-wake',
  // A fresh target schema already has the column.
  skipIfColumns: { table: 'cross_session_reports', columns: ['wake'] },
  statements: [
    'ALTER TABLE cross_session_reports ADD COLUMN wake INTEGER NOT NULL DEFAULT 0 CHECK (wake IN (0, 1))',
  ],
} satisfies AppMigration

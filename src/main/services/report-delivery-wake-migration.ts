import type { AppMigration } from './database-migrations'
import { REPORT_DELIVERY_WAKE_MIGRATION_ID } from './session-host-schema-identity'

/**
 * Whether a report delivery may wake its target (ADR 0030, amended 2026-12-04): a report a Worker
 * whose result is in sends its parent or Queen wakes an idle one once its Run ends. A delivery
 * recorded before has `0`: it wakes no one, as when it was sent, so a report left `pending` for
 * days or weeks never starts a Run on news that old. Its target still reads it at its next Run.
 */
export const REPORT_DELIVERY_WAKE_MIGRATION = {
  id: REPORT_DELIVERY_WAKE_MIGRATION_ID,
  name: 'report-delivery-wake',
  // A fresh target schema already has the column.
  skipIfColumns: { table: 'cross_session_report_deliveries', columns: ['may_wake'] },
  statements: [
    'ALTER TABLE cross_session_report_deliveries ADD COLUMN may_wake INTEGER NOT NULL DEFAULT 0',
  ],
} satisfies AppMigration

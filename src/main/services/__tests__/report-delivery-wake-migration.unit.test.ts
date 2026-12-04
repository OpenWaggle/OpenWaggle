import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from '../database-migrations'
import { REPORT_DELIVERY_WAKE_MIGRATION } from '../report-delivery-wake-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'

describe('Report delivery wake migration', () => {
  it('is migration 90, which this binary supports', () => {
    expect(REPORT_DELIVERY_WAKE_MIGRATION.id).toBe(90)
    expect(APP_MIGRATIONS).toContain(REPORT_DELIVERY_WAKE_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      REPORT_DELIVERY_WAKE_MIGRATION.id,
    )
  })

  // A report left pending before reports could wake never starts a Run on news that old.
  it('marks every delivery recorded before as one that wakes no one', () => {
    const database = new Database(':memory:')
    try {
      database.exec(
        'CREATE TABLE cross_session_report_deliveries (report_id TEXT, target_session_id TEXT)',
      )
      database.exec(`INSERT INTO cross_session_report_deliveries VALUES ('report-1', 'queen')`)
      for (const statement of REPORT_DELIVERY_WAKE_MIGRATION.statements) database.exec(statement)
      expect(
        database.prepare('SELECT may_wake FROM cross_session_report_deliveries').get(),
      ).toEqual({ may_wake: 0 })
    } finally {
      database.close()
    }
  })
})

import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from '../database-migrations'
import { REPORT_WAKE_MIGRATION } from '../report-wake-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'

describe('report wake migration', () => {
  it('is migration 100, the newest this binary supports', () => {
    expect(REPORT_WAKE_MIGRATION.id).toBe(100)
    expect(APP_MIGRATIONS.at(-1)).toBe(REPORT_WAKE_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBe(REPORT_WAKE_MIGRATION.id)
  })

  // Reports written before migration 100 default to wake = 0 so old pending rows never wake on upgrade.
  it('defaults pre-existing reports to wake = 0', () => {
    const database = new Database(':memory:')
    try {
      database.exec(
        'CREATE TABLE cross_session_reports (id TEXT PRIMARY KEY, request_reply INTEGER NOT NULL)',
      )
      database.exec(`INSERT INTO cross_session_reports (id, request_reply) VALUES ('report-1', 1)`)
      for (const statement of REPORT_WAKE_MIGRATION.statements) database.exec(statement)
      expect(
        database.prepare('SELECT wake FROM cross_session_reports WHERE id = ?').get('report-1'),
      ).toEqual({ wake: 0 })
    } finally {
      database.close()
    }
  })
})

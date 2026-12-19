import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from '../database-migrations'
import { ORCHESTRATION_UPDATE_HISTORY_MIGRATION } from '../orchestration-update-history-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'

/** The table as migration 87 left it: one row per Worker Run and state. */
const UPDATES_BEFORE = `
  CREATE TABLE session_orchestration_updates (
    id TEXT PRIMARY KEY,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    worker_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    delegation_id TEXT NOT NULL REFERENCES delegation_contracts(id) ON DELETE CASCADE,
    source_run_id TEXT NOT NULL REFERENCES session_runs(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('ready_for_review', 'needs_attention')),
    summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'delivered')),
    delivered_run_id TEXT REFERENCES session_runs(id),
    delivered_item_id TEXT,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    trigger_caller_id TEXT,
    UNIQUE (delegation_id, source_run_id, state)
  )
`

function migratedDatabase() {
  const database = new Database(':memory:')
  database.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
  database.exec('CREATE TABLE session_runs (id TEXT PRIMARY KEY)')
  database.exec('CREATE TABLE delegation_contracts (id TEXT PRIMARY KEY)')
  database.exec(UPDATES_BEFORE)
  database.exec(`INSERT INTO sessions (id) VALUES ('queen'), ('worker')`)
  database.exec(`INSERT INTO session_runs (id) VALUES ('run-1')`)
  database.exec(`INSERT INTO delegation_contracts (id) VALUES ('delegation-1')`)
  database.exec(`
    INSERT INTO session_orchestration_updates (
      id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, summary,
      status, created_at, trigger_caller_id
    ) VALUES (
      'update-1', 'queen', 'worker', 'delegation-1', 'run-1', 'ready_for_review', 'Result.',
      'pending', 100, 'session-agent:worker:run-1'
    )
  `)
  for (const statement of ORCHESTRATION_UPDATE_HISTORY_MIGRATION.statements) {
    database.exec(statement)
  }
  return database
}

describe('orchestration update history migration', () => {
  it('is migration 97, which this binary supports', () => {
    expect(ORCHESTRATION_UPDATE_HISTORY_MIGRATION.id).toBe(97)
    expect(APP_MIGRATIONS).toContain(ORCHESTRATION_UPDATE_HISTORY_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      ORCHESTRATION_UPDATE_HISTORY_MIGRATION.id,
    )
  })

  // A submission and the reply of the same Run used to share one row, so the reply replaced the
  // submission before the parent read it (ADR 0030, amended 2026-12-14).
  it('keeps the existing update and lets one Run record several in the same state', () => {
    const database = migratedDatabase()
    try {
      database.exec(`
        INSERT INTO session_orchestration_updates (
          id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, kind,
          summary, status, created_at
        ) VALUES (
          'update-2', 'queen', 'worker', 'delegation-1', 'run-1', 'ready_for_review', 'reply',
          'Done, submitted.', 'pending', 200
        )
      `)
      expect(
        database
          .prepare(
            `SELECT id, summary, kind, submission_revision, may_wake, trigger_caller_id
             FROM session_orchestration_updates ORDER BY created_at`,
          )
          .all(),
      ).toEqual([
        {
          id: 'update-1',
          summary: 'Result.',
          kind: null,
          submission_revision: null,
          may_wake: 1,
          trigger_caller_id: 'session-agent:worker:run-1',
        },
        {
          id: 'update-2',
          summary: 'Done, submitted.',
          kind: 'reply',
          submission_revision: null,
          may_wake: 1,
          trigger_caller_id: null,
        },
      ])
    } finally {
      database.close()
    }
  })

  it('creates the indexes the table had again, and one by Delegation', () => {
    const database = migratedDatabase()
    try {
      const indexes = database
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type = 'index' AND tbl_name = 'session_orchestration_updates'
             AND name NOT LIKE 'sqlite_autoindex%'
           ORDER BY name`,
        )
        .all()
      expect(indexes).toEqual([
        { name: 'idx_fk_session_orchestration_updates_delivered_run_id' },
        { name: 'idx_fk_session_orchestration_updates_source_run_id' },
        { name: 'idx_fk_session_orchestration_updates_worker_session_id' },
        { name: 'idx_session_orchestration_updates_delegation' },
        { name: 'idx_session_orchestration_updates_pending' },
      ])
    } finally {
      database.close()
    }
  })
})

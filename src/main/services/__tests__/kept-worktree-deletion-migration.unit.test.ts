import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from '../database-migrations'
import { KEPT_WORKTREE_DELETION_MIGRATION } from '../kept-worktree-deletion-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'

describe('kept worktree deletion migration (#634)', () => {
  it('is migration 98, within the range this binary supports', () => {
    expect(KEPT_WORKTREE_DELETION_MIGRATION.id).toBe(98)
    expect(APP_MIGRATIONS).toContain(KEPT_WORKTREE_DELETION_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      KEPT_WORKTREE_DELETION_MIGRATION.id,
    )
  })

  // A deletion journaled before it kept no worktree: every one before it removed or refused.
  it('gives the deletions journaled before it no kept worktree', () => {
    const database = new Database(':memory:')
    try {
      database.exec('CREATE TABLE session_deletion_operations (session_id TEXT PRIMARY KEY)')
      database.exec(`INSERT INTO session_deletion_operations (session_id) VALUES ('session-1')`)
      for (const statement of KEPT_WORKTREE_DELETION_MIGRATION.statements) database.exec(statement)
      expect(
        database.prepare('SELECT kept_worktree_path FROM session_deletion_operations').get(),
      ).toEqual({ kept_worktree_path: null })
    } finally {
      database.close()
    }
  })
})

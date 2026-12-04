import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { CHAT_FOLDER_DELETION_MIGRATION } from '../chat-folder-deletion-migration'
import { APP_MIGRATIONS } from '../database-migrations'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'

describe('Chat folder deletion migration', () => {
  it('is migration 91, which this binary supports', () => {
    expect(CHAT_FOLDER_DELETION_MIGRATION.id).toBe(91)
    expect(APP_MIGRATIONS).toContain(CHAT_FOLDER_DELETION_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      CHAT_FOLDER_DELETION_MIGRATION.id,
    )
  })

  // A deletion journaled before it belongs to a project Session, which owns no Chat folder.
  it('gives the deletions journaled before it no Chat folder', () => {
    const database = new Database(':memory:')
    try {
      database.exec('CREATE TABLE session_deletion_operations (session_id TEXT PRIMARY KEY)')
      database.exec(`INSERT INTO session_deletion_operations (session_id) VALUES ('session-1')`)
      for (const statement of CHAT_FOLDER_DELETION_MIGRATION.statements) database.exec(statement)
      expect(
        database.prepare('SELECT chat_folder_workspace_id FROM session_deletion_operations').get(),
      ).toEqual({ chat_folder_workspace_id: null })
    } finally {
      database.close()
    }
  })
})

import type { AppMigration } from './database-migrations'
import { SESSION_ATTACHMENT_TARGET_SCHEMA_STATEMENTS } from './session-host-attachment-schema'
import { MAX_BROWSER_ATTACHMENT_METADATA_LENGTH } from './session-host-browser-attachment-migration'
import { CHAT_FOLDER_ATTACHMENT_MIGRATION_ID } from './session-host-schema-identity'

const REBUILT_TABLE = 'session_prepared_attachments_with_files'

const PREPARED_ATTACHMENT_COLUMNS = `
  id, owner_caller_id, preparation_request_id, session_id, kind, origin, name, real_path,
  mime_type, size_bytes, source_base64, extracted_text, created_at, bound_at, expires_at,
  browser_preview_json`

/**
 * The files the user attached in a Chat, by the Chat folder they were copied into (ADR 0075):
 * the name each copy got there, which is never an existing file's, so a later Run delivering the
 * same attachment finds its copy instead of making another.
 */
export const CHAT_FOLDER_ATTACHMENT_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE chat_folder_attachments (
    workspace_id TEXT NOT NULL REFERENCES workspace_resources(id) ON DELETE CASCADE,
    attachment_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, attachment_id)
  )
  `,
] as const

/**
 * A Chat accepts a file of any type (ADR 0075): one the reader refuses is a `file` attachment the
 * agent gets only as its copy in the Chat folder. SQLite cannot change a CHECK in place, so the
 * prepared attachments table is rebuilt, as the browser preview migration did; nothing refers to
 * it, and its indexes are created again.
 */
export const CHAT_FOLDER_ATTACHMENT_MIGRATION = {
  id: CHAT_FOLDER_ATTACHMENT_MIGRATION_ID,
  name: 'chat-folder-attachments',
  statements: [
    `CREATE TABLE ${REBUILT_TABLE} (
      id TEXT PRIMARY KEY,
      owner_caller_id TEXT NOT NULL,
      preparation_request_id TEXT NOT NULL,
      session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('text', 'image', 'pdf', 'file')),
      origin TEXT NOT NULL CHECK (origin IN ('user-file', 'auto-paste-text', 'browser-preview')),
      name TEXT NOT NULL,
      real_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
      source_base64 TEXT NOT NULL,
      extracted_text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      bound_at INTEGER,
      expires_at INTEGER,
      browser_preview_json TEXT CHECK (browser_preview_json IS NULL OR
        (length(browser_preview_json) <= ${MAX_BROWSER_ATTACHMENT_METADATA_LENGTH} AND json_valid(browser_preview_json)))
    )`,
    `INSERT INTO ${REBUILT_TABLE} (${PREPARED_ATTACHMENT_COLUMNS})
     SELECT ${PREPARED_ATTACHMENT_COLUMNS} FROM session_prepared_attachments`,
    'DROP TABLE session_prepared_attachments',
    `ALTER TABLE ${REBUILT_TABLE} RENAME TO session_prepared_attachments`,
    ...SESSION_ATTACHMENT_TARGET_SCHEMA_STATEMENTS.slice(1),
    ...CHAT_FOLDER_ATTACHMENT_SCHEMA_STATEMENTS,
  ],
} satisfies AppMigration

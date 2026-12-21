import type { ExtensionSqliteDatabase, ExtensionSqliteMigration } from '@openwaggle/extension-sdk'

/**
 * The notebook's one database, shared by the trusted main module (the Memory provider) and the
 * settings section (the note count and Reset notebook). Both open it by this name through
 * `sdk.sqlite`, so the Host gives them the same file and the same handle.
 */
export const NOTEBOOK_DATABASE = 'notes'

const GENERATION_KEY = 'generation'

/**
 * Notes keyed by scope and provider ID, an FTS5 index kept in step by triggers, and a `meta`
 * generation the settings section bumps on Reset notebook, so the main module can notice the
 * change and tell OpenWaggle (`sdk.memory.notifyChanged`).
 */
export const NOTEBOOK_MIGRATIONS: readonly ExtensionSqliteMigration[] = [
  {
    version: 1,
    name: 'notes',
    sql: [
      `CREATE TABLE notes (
        row_id INTEGER PRIMARY KEY,
        scope_key TEXT NOT NULL,
        id TEXT NOT NULL,
        text TEXT NOT NULL,
        details TEXT,
        load TEXT NOT NULL,
        expires_at INTEGER,
        source_session_id TEXT,
        imported_from TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        generated_by TEXT NOT NULL,
        confirmed_by_user_at INTEGER,
        UNIQUE (scope_key, id)
      )`,
      'CREATE INDEX notes_source_session ON notes (source_session_id)',
      `CREATE VIRTUAL TABLE notes_fts USING fts5(
        text,
        details,
        content = 'notes',
        content_rowid = 'row_id',
        tokenize = 'unicode61 remove_diacritics 2'
      )`,
      `CREATE TRIGGER notes_after_insert AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts (rowid, text, details) VALUES (new.row_id, new.text, new.details);
      END`,
      `CREATE TRIGGER notes_after_delete AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts (notes_fts, rowid, text, details)
          VALUES ('delete', old.row_id, old.text, old.details);
      END`,
      `CREATE TRIGGER notes_after_update AFTER UPDATE ON notes BEGIN
        INSERT INTO notes_fts (notes_fts, rowid, text, details)
          VALUES ('delete', old.row_id, old.text, old.details);
        INSERT INTO notes_fts (rowid, text, details) VALUES (new.row_id, new.text, new.details);
      END`,
      'CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)',
      `INSERT INTO meta (key, value) VALUES ('${GENERATION_KEY}', 0)`,
    ],
  },
]

interface CountRow {
  readonly count: number
}

interface GenerationRow {
  readonly value: number
}

/** Opens the notebook database and brings its schema up to date. */
export async function openNotebookDatabase(sqlite: {
  readonly open: (name: string) => Promise<ExtensionSqliteDatabase>
}) {
  const db = await sqlite.open(NOTEBOOK_DATABASE)
  await db.migrate(NOTEBOOK_MIGRATIONS)
  return db
}

/** Every note in every scope. */
export async function countNotebookNotes(db: ExtensionSqliteDatabase) {
  const row = await db.get<CountRow>('SELECT count(*) AS count FROM notes')
  return row?.count ?? 0
}

/** The number Reset notebook bumps; the main module compares it to notice a reset. */
export async function readNotebookGeneration(db: ExtensionSqliteDatabase) {
  const row = await db.get<GenerationRow>('SELECT value FROM meta WHERE key = ?', [GENERATION_KEY])
  return row?.value ?? 0
}

/** Deletes every note in one transaction and bumps the generation. */
export async function resetNotebook(db: ExtensionSqliteDatabase) {
  await db.transaction([
    { sql: 'DELETE FROM notes' },
    { sql: 'UPDATE meta SET value = value + 1 WHERE key = ?', params: [GENERATION_KEY] },
  ])
}

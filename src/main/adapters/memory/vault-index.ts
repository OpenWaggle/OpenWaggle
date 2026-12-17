/**
 * The Vault provider's search index (#622 decision 24): one SQLite file per vault in OpenWaggle's
 * own data folder, never in the vault. It keeps what each page held when last read (its size and
 * modification time, so an unchanged page is not read again), the page cut into passages for word
 * search through FTS5, and a vector per passage for meaning search once the model has embedded it.
 * The index is a cache of the vault: a file from another schema version is rebuilt from scratch.
 */
import Database from 'better-sqlite3'
import { parseJsonUnknown, safeDecodeUnknown, Schema } from '@shared/schema'
import { noteRecordSchema } from '@shared/schemas/memory'
import type { NoteLoadKind } from '@shared/types/memory'
import { isNoteId, type Note } from '../../domain/memory/note'

const SCHEMA_VERSION = 1
/** Folds a path's letter case in SQL as JavaScript does; SQLite's `lower` folds only ASCII. */
export const VAULT_FOLD_FUNCTION = 'vault_fold'
/** Another statement on the same file (a second Host process) waits this long for its turn. */
const BUSY_TIMEOUT_MS = 5000

const SCHEMA = `
CREATE TABLE pages (
  path TEXT PRIMARY KEY,
  modified_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  size INTEGER NOT NULL,
  kind TEXT NOT NULL,
  load TEXT NOT NULL,
  body TEXT NOT NULL,
  agent_json TEXT,
  agent_retired INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE passages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX passages_path ON passages(path);
CREATE VIRTUAL TABLE passages_fts USING fts5(
  title, text, content='passages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TABLE passage_vectors (passage_id INTEGER PRIMARY KEY, vector BLOB NOT NULL);
CREATE TRIGGER passages_added AFTER INSERT ON passages BEGIN
  INSERT INTO passages_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;
CREATE TRIGGER passages_removed AFTER DELETE ON passages BEGIN
  INSERT INTO passages_fts(passages_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
  DELETE FROM passage_vectors WHERE passage_id = old.id;
END;
`

/** What the index holds of one page: `never` and `skipped` pages keep only their stamp. */
export interface IndexedPage {
  readonly path: string
  readonly modifiedAt: number
  readonly createdAt: number
  readonly size: number
  /** `page`, read; `never`, marked `openwaggle: never`; `skipped`, too large or not readable. */
  readonly kind: 'page' | 'never' | 'skipped'
  readonly load: NoteLoadKind
  readonly body: string
  /** The agent's note when the header carries one; whether it is the agent's depends on where it is. */
  readonly agent: { readonly note: Note; readonly retired: boolean } | null
}

/** A page's passages as the index searches them: its title, and each part of its text. */
export interface PagePassages {
  readonly title: string
  readonly passages: readonly string[]
}

const pageRowSchema = Schema.Struct({
  path: Schema.String,
  modified_at: Schema.Number,
  created_at: Schema.Number,
  size: Schema.Number,
  kind: Schema.Literals(['page', 'never', 'skipped']),
  load: Schema.Literals(['always', 'on-demand']),
  body: Schema.String,
  agent_json: Schema.NullOr(Schema.String),
  agent_retired: Schema.Number,
})

function parsedJson(text: string) {
  try {
    return parseJsonUnknown(text)
  } catch {
    return null
  }
}

function agentOfRow(row: typeof pageRowSchema.Type) {
  if (row.agent_json === null) return null
  const decoded = safeDecodeUnknown(noteRecordSchema, parsedJson(row.agent_json))
  if (!decoded.success) return null
  const { id } = decoded.data
  if (!isNoteId(id)) return null
  const note: Note = { ...decoded.data, id }
  return { note, retired: row.agent_retired === 1 }
}

function pageOfRow(value: unknown) {
  const decoded = safeDecodeUnknown(pageRowSchema, value)
  if (!decoded.success) return null
  const row = decoded.data
  const page: IndexedPage = {
    path: row.path,
    modifiedAt: row.modified_at,
    createdAt: row.created_at,
    size: row.size,
    kind: row.kind,
    load: row.load,
    body: row.body,
    agent: agentOfRow(row),
  }
  return page
}

function openDatabase(file: string) {
  const db = new Database(file, { timeout: BUSY_TIMEOUT_MS })
  db.pragma('journal_mode = WAL')
  db.function(VAULT_FOLD_FUNCTION, { deterministic: true }, (value: unknown) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  const version: unknown = db.pragma('user_version', { simple: true })
  if (version !== SCHEMA_VERSION) {
    for (const table of ['passages_fts', 'passage_vectors', 'passages', 'pages']) {
      db.exec(`DROP TABLE IF EXISTS ${table}`)
    }
    db.exec(SCHEMA)
    db.pragma(`user_version = ${String(SCHEMA_VERSION)}`)
  }
  return db
}

export type VaultIndexDatabase = Database.Database

/** One vault's index file: its pages in memory, its passages and vectors in SQLite. */
export class VaultIndex {
  readonly db: VaultIndexDatabase
  readonly #pages = new Map<string, IndexedPage>()
  readonly #putPage
  readonly #removePage
  readonly #removePassages
  readonly #addPassage

  constructor(file: string) {
    this.db = openDatabase(file)
    for (const value of this.db.prepare('SELECT * FROM pages').all()) {
      const page = pageOfRow(value)
      if (page !== null) this.#pages.set(page.path, page)
    }
    this.#putPage = this.db.prepare(
      `INSERT OR REPLACE INTO pages (path, modified_at, created_at, size, kind, load, body, agent_json, agent_retired)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    this.#removePage = this.db.prepare('DELETE FROM pages WHERE path = ?')
    this.#removePassages = this.db.prepare('DELETE FROM passages WHERE path = ?')
    this.#addPassage = this.db.prepare(
      'INSERT INTO passages (path, ordinal, title, text) VALUES (?, ?, ?, ?)',
    )
  }

  get pages(): ReadonlyMap<string, IndexedPage> {
    return this.#pages
  }

  /** Records pages read again, with their passages, and forgets pages that are gone, at once. */
  apply(
    changed: readonly { readonly page: IndexedPage; readonly passages: PagePassages | null }[],
    removed: readonly string[],
  ) {
    if (changed.length === 0 && removed.length === 0) return
    this.db.transaction(() => {
      for (const path of removed) {
        this.#removePassages.run(path)
        this.#removePage.run(path)
      }
      for (const { page, passages } of changed) this.#write(page, passages)
    })()
    for (const path of removed) this.#pages.delete(path)
    for (const { page } of changed) this.#pages.set(page.path, page)
  }

  #write(page: IndexedPage, passages: PagePassages | null) {
    const agent = page.agent === null ? null : JSON.stringify(page.agent.note)
    this.#putPage.run(
      page.path,
      page.modifiedAt,
      page.createdAt,
      page.size,
      page.kind,
      page.load,
      page.body,
      agent,
      page.agent?.retired === true ? 1 : 0,
    )
    this.#removePassages.run(page.path)
    if (passages === null) return
    passages.passages.forEach((text, ordinal) => {
      this.#addPassage.run(page.path, ordinal, passages.title, text)
    })
  }

  close() {
    this.db.close()
  }
}

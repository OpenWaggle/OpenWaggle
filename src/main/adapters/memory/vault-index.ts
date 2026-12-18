/**
 * The Vault provider's search index (#622 decision 24): one SQLite file per vault in OpenWaggle's
 * own data folder, never in the vault. It keeps what each page held when last read (its size and
 * modification time, so an unchanged page is not read again), the page cut into passages for word
 * search through FTS5, and a vector per passage for meaning search once the model has embedded it.
 * The index is a cache of the vault: a file from another schema version is rebuilt from scratch.
 * Only each page's stamp, load and agent note stay in memory; a page's text stays in the file and
 * is read when a caller needs it, so a vault of thousands of pages does not sit in the Host's heap.
 */
import Database from 'better-sqlite3'
import type { NoteLoadKind } from '@shared/types/memory'
import { isNoteId, type Note } from '../../domain/memory/note'
import { decodeAgentNote, decodePageRow, decodeTextRows, type VaultPageRow } from './vault-rows'

/** 2: passages are cut from the scrubbed text (PR #650 review), so an index of 1 is cut again. */
const SCHEMA_VERSION = 2
/** Folds a path's letter case in SQL as JavaScript does; SQLite's `lower` folds only ASCII. */
export const VAULT_FOLD_FUNCTION = 'vault_fold'
/** Another statement on the same file (a second Host process) waits this long for its turn. */
const BUSY_TIMEOUT_MS = 5000
/** How long to wait before trying again a step SQLite refused as busy without waiting itself. */
const BUSY_RETRY_MS = 10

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

/**
 * What the index keeps in memory of one page: `never` and `skipped` pages keep only their stamp.
 * Its text is in the index file (`VaultIndex.bodyOf`).
 */
export interface IndexedPage {
  readonly path: string
  readonly modifiedAt: number
  readonly createdAt: number
  readonly size: number
  /** `page`, read; `never`, marked `openwaggle: never`; `skipped`, too large or not readable. */
  readonly kind: 'page' | 'never' | 'skipped'
  readonly load: NoteLoadKind
  /** The agent's note when the header carries one; whether it is the agent's depends on where it is. */
  readonly agent: { readonly note: Note; readonly retired: boolean } | null
}

/** A page's passages as the index searches them: its title, and each part of its text. */
export interface PagePassages {
  readonly title: string
  readonly passages: readonly string[]
}

function agentOfRow(row: VaultPageRow) {
  const record = row.agent_json === null ? null : decodeAgentNote(row.agent_json)
  if (record === null || !isNoteId(record.id)) return null
  const note: Note = { ...record, id: record.id }
  return { note, retired: row.agent_retired === 1 }
}

function pageOfRow(value: unknown) {
  const row = decodePageRow(value)
  if (row === null) return null
  const page: IndexedPage = {
    path: row.path,
    modifiedAt: row.modified_at,
    createdAt: row.created_at,
    size: row.size,
    kind: row.kind,
    load: row.load,
    agent: agentOfRow(row),
  }
  return page
}

function isBusy(error: unknown) {
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
  return typeof code === 'string' && code.startsWith('SQLITE_BUSY')
}

/**
 * Runs `step`, again while SQLite answers busy, for up to the busy timeout. Switching a new file to
 * WAL while another Host opens it is refused at once, without SQLite's own wait.
 */
function whenNotBusy<T>(step: () => T) {
  const deadline = Date.now() + BUSY_TIMEOUT_MS
  const pause = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  while (true) {
    try {
      return step()
    } catch (error) {
      if (!isBusy(error) || Date.now() >= deadline) throw error
      Atomics.wait(pause, 0, 0, BUSY_RETRY_MS)
    }
  }
}

function schemaVersion(db: Database.Database) {
  const version: unknown = db.pragma('user_version', { simple: true })
  return version
}

/**
 * Opens the index, made or rebuilt when its schema is another version. Several Hosts may open a
 * new file at once: the check and the rebuild run in one write transaction, so the first makes the
 * schema and the others find it made.
 */
function openDatabase(file: string) {
  const db = new Database(file, { timeout: BUSY_TIMEOUT_MS })
  whenNotBusy(() => db.pragma('journal_mode = WAL'))
  db.function(VAULT_FOLD_FUNCTION, { deterministic: true }, (value: unknown) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  const rebuild = db.transaction(() => {
    if (schemaVersion(db) === SCHEMA_VERSION) return
    for (const table of ['passages_fts', 'passage_vectors', 'passages', 'pages']) {
      db.exec(`DROP TABLE IF EXISTS ${table}`)
    }
    db.exec(SCHEMA)
    db.pragma(`user_version = ${String(SCHEMA_VERSION)}`)
  })
  if (schemaVersion(db) !== SCHEMA_VERSION) whenNotBusy(() => rebuild.immediate())
  return db
}

export type VaultIndexDatabase = Database.Database

/** A page read now: what the index keeps in memory, its text and its passages. */
export interface ReadPage {
  readonly page: IndexedPage
  /** The text after the header (an agent page's details); empty for a page Memory leaves out. */
  readonly body: string
  readonly passages: PagePassages | null
}

/** One vault's index file: its pages' stamps in memory, their text, passages and vectors in SQLite. */
export class VaultIndex {
  readonly db: VaultIndexDatabase
  readonly #pages = new Map<string, IndexedPage>()
  readonly #putPage
  readonly #removePage
  readonly #removePassages
  readonly #addPassage
  readonly #body

  constructor(file: string) {
    this.db = openDatabase(file)
    const stamps = this.db.prepare(
      'SELECT path, modified_at, created_at, size, kind, load, agent_json, agent_retired FROM pages',
    )
    for (const value of stamps.all()) {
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
    this.#body = this.db.prepare('SELECT body AS text FROM pages WHERE path = ?')
  }

  get pages(): ReadonlyMap<string, IndexedPage> {
    return this.#pages
  }

  /** The text of the page at `path` as last read; empty when the index holds none. */
  bodyOf(path: string) {
    return decodeTextRows(this.#body.all(path))[0]?.text ?? ''
  }

  /** Records pages read again, with their passages, and forgets pages that are gone, at once. */
  apply(changed: readonly ReadPage[], removed: readonly string[]) {
    if (changed.length === 0 && removed.length === 0) return
    this.db.transaction(() => {
      for (const path of removed) {
        this.#removePassages.run(path)
        this.#removePage.run(path)
      }
      for (const read of changed) this.#write(read)
    })()
    for (const path of removed) this.#pages.delete(path)
    for (const { page } of changed) this.#pages.set(page.path, page)
  }

  #write({ page, body, passages }: ReadPage) {
    const agent = page.agent === null ? null : JSON.stringify(page.agent.note)
    this.#putPage.run(
      page.path,
      page.modifiedAt,
      page.createdAt,
      page.size,
      page.kind,
      page.load,
      body,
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

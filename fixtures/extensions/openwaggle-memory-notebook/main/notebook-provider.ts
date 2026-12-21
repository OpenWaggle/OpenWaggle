import {
  defineMemoryProvider,
  type ExtensionEmbeddingsSdk,
  type ExtensionSqliteDatabase,
  type MemoryProviderScope,
  type MemoryProviderWriteNote,
} from '@openwaggle/extension-sdk'
import {
  expiryCondition,
  NOTE_COLUMNS,
  type NoteRow,
  noteOfRow,
  placeholders,
  rowValuesOf,
  scopeKeyOf,
  scopeOfKey,
} from './notebook-notes.ts'
import { NOTEBOOK_PROVIDER_ID } from '../shared/notebook-database.ts'
import { searchNotebook } from './notebook-search.ts'

export const NOTEBOOK_SETTINGS_SECTION_ID = 'notebook.settings'

const NOTE_COLUMN_COUNT = NOTE_COLUMNS.split(',').length
const UPDATED_COLUMNS = NOTE_COLUMNS.split(',')
  .map((column) => column.trim())
  .filter((column) => column !== 'scope_key' && column !== 'id')
  .map((column) => `${column} = excluded.${column}`)
  .join(', ')

/** The database the provider works on, or why it could not be opened. */
export type NotebookDatabase =
  | { readonly kind: 'open'; readonly db: ExtensionSqliteDatabase }
  | { readonly kind: 'unavailable'; readonly message: string }

interface IdRow {
  readonly id: string
}

function existingIds(
  db: ExtensionSqliteDatabase,
  scope: MemoryProviderScope,
  ids: readonly string[],
) {
  if (ids.length === 0) return Promise.resolve([])
  return db
    .query<IdRow>(
      `SELECT id FROM notes WHERE scope_key = ? AND id IN (${placeholders(ids.length)})`,
      [scopeKeyOf(scope), ...ids],
    )
    .then((rows) => rows.map((row) => row.id))
}

function upsertStatement(scope: MemoryProviderScope, note: MemoryProviderWriteNote) {
  return {
    sql: `INSERT INTO notes (${NOTE_COLUMNS}) VALUES (${placeholders(NOTE_COLUMN_COUNT)})
      ON CONFLICT (scope_key, id) DO UPDATE SET ${UPDATED_COLUMNS}`,
    params: rowValuesOf(scope, note),
  }
}

function deleteStatement(scope: MemoryProviderScope, ids: readonly string[]) {
  return {
    sql: `DELETE FROM notes WHERE scope_key = ? AND id IN (${placeholders(ids.length)})`,
    params: [scopeKeyOf(scope), ...ids],
  }
}

async function readNote(db: ExtensionSqliteDatabase, scope: MemoryProviderScope, id: string) {
  const row = await db.get<NoteRow>('SELECT * FROM notes WHERE scope_key = ? AND id = ?', [
    scopeKeyOf(scope),
    id,
  ])
  if (row === undefined) throw new Error(`The notebook lost note "${id}" right after saving it.`)
  return noteOfRow(row)
}

/**
 * The read-write `notebook` provider over the Host-managed SQLite database: Personal and Project
 * notes, FTS5 search with an embeddings re-rank, and every optional operation of the contract.
 */
export function createNotebookProvider(input: {
  readonly database: NotebookDatabase
  readonly embeddings: ExtensionEmbeddingsSdk | undefined
  readonly now?: () => number
}) {
  const now = input.now ?? Date.now
  const database = input.database
  const open = () => {
    if (database.kind === 'unavailable') throw new Error(database.message)
    return database.db
  }

  return defineMemoryProvider({
    id: NOTEBOOK_PROVIDER_ID,
    name: 'Notebook',
    description: 'Notes kept in a SQLite database OpenWaggle manages for this extension.',
    storageKind: 'local',
    scopes: ['personal', 'project'],
    settingsSectionId: NOTEBOOK_SETTINGS_SECTION_ID,
    async list(request) {
      const expiry = expiryCondition(request.expiry, now())
      const rows = await open().query<NoteRow>(
        `SELECT * FROM notes WHERE scope_key = ? AND ${expiry.sql}
          ${request.load === undefined ? '' : 'AND load = ?'}
          ORDER BY updated_at DESC, id`,
        [
          scopeKeyOf(request.scope),
          ...expiry.params,
          ...(request.load === undefined ? [] : [request.load]),
        ],
      )
      return { notes: rows.map(noteOfRow) }
    },
    async search(request) {
      const results = await searchNotebook({
        db: open(),
        embeddings: input.embeddings,
        request,
        now: now(),
      })
      return { results }
    },
    async save(request) {
      const db = open()
      const replaces = [...new Set(request.replaces ?? [])].filter((id) => id !== request.note.id)
      const replaced = await existingIds(db, request.scope, replaces)
      const movedFrom = request.movedFrom
      await db.transaction([
        upsertStatement(request.scope, request.note),
        ...(replaced.length === 0 ? [] : [deleteStatement(request.scope, replaced)]),
        ...(movedFrom === undefined || scopeKeyOf(movedFrom) === scopeKeyOf(request.scope)
          ? []
          : [deleteStatement(movedFrom, [request.note.id])]),
      ])
      return { note: await readNote(db, request.scope, request.note.id), replaced }
    },
    async delete(request) {
      const db = open()
      const deleted = await existingIds(db, request.scope, [...new Set(request.ids)])
      if (deleted.length > 0) {
        const statement = deleteStatement(request.scope, deleted)
        await db.run(statement.sql, statement.params)
      }
      return { deleted }
    },
    async listBySourceSession(request) {
      const rows = await open().query<NoteRow>(
        `SELECT * FROM notes WHERE source_session_id = ?
          ${request.scope === undefined ? '' : 'AND scope_key = ?'}
          ORDER BY updated_at DESC, id`,
        [
          request.sourceSessionId,
          ...(request.scope === undefined ? [] : [scopeKeyOf(request.scope)]),
        ],
      )
      return {
        notes: rows.map((row) => ({ scope: scopeOfKey(row.scope_key), note: noteOfRow(row) })),
      }
    },
    async setLoad(request) {
      await open().run('UPDATE notes SET load = ? WHERE scope_key = ? AND id = ?', [
        request.load,
        scopeKeyOf(request.scope),
        request.id,
      ])
    },
    async getStatus() {
      if (database.kind === 'unavailable')
        return { state: 'unavailable', message: database.message }
      try {
        await database.db.get('SELECT 1 FROM notes LIMIT 1')
        return { state: 'ready' }
      } catch (error) {
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'The notebook database cannot be read.',
        }
      }
    },
  })
}

// A worker that commits Sessions while the cutover validates. It runs in the test's process, so it
// opens the database with the cutover's SQLite library, whose path its workerData carries: a second
// SQLite copy closing its descriptor would drop the cutover connection's locks (#371).
import type BetterSqlite3 from 'better-sqlite3'
import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import type { ConcurrentSessionWriterData } from '../../../src/main/test-support/script-fixtures.ts'

const SESSIONS = 150
const PAUSE_MS = 2
const BUSY_TIMEOUT_MS = 1000

function isWriterData(value: unknown): value is ConcurrentSessionWriterData {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'databasePath') === 'string' &&
    typeof Reflect.get(value, 'betterSqlitePath') === 'string'
  )
}

function isDatabaseConstructor(value: unknown): value is typeof BetterSqlite3 {
  return typeof value === 'function'
}

function isColumn(value: unknown): value is { readonly name: string } {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'name') === 'string'
  )
}

function isBinding(
  value: unknown,
): value is { readonly workspace_id: unknown; readonly bound_at: unknown } {
  return (
    typeof value === 'object' && value !== null && 'workspace_id' in value && 'bound_at' in value
  )
}

const data: unknown = workerData
if (!isWriterData(data)) throw new Error('The writer needs a database and better-sqlite3 path.')
const Database: unknown = createRequire(import.meta.url)(data.betterSqlitePath)
if (!isDatabaseConstructor(Database)) throw new Error('better-sqlite3 has no Database.')
const database = new Database(data.databasePath, { timeout: BUSY_TIMEOUT_MS })
const columns = database
  .prepare('PRAGMA table_info(sessions)')
  .all()
  .filter(isColumn)
  .map((row) => row.name)
const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`
const select = columns.map((column) =>
  column === 'id' || column === 'pi_session_id' || column === 'title' ? '?' : quoted(column),
)
const cloneSession = database.prepare(
  `INSERT INTO sessions (${columns.map(quoted).join(', ')}) SELECT ${select.join(', ')} FROM sessions LIMIT 1`,
)
const binding: unknown = database
  .prepare('SELECT workspace_id, bound_at FROM session_workspace_bindings LIMIT 1')
  .get()
if (!isBinding(binding)) throw new Error('The database has no workspace binding to copy.')
const bindWorkspace = database.prepare(
  'INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at) VALUES (?, ?, ?)',
)
let inserted = 0
parentPort?.postMessage({ kind: 'ready' })
for (let index = 0; index < SESSIONS; index += 1) {
  const id = `concurrent-session-${index}`
  try {
    database.exec('BEGIN IMMEDIATE')
    cloneSession.run(id, `pi-${id}`, `Concurrent ${index}`)
    bindWorkspace.run(id, binding.workspace_id, binding.bound_at)
    database.exec('COMMIT')
    inserted += 1
  } catch {
    try {
      database.exec('ROLLBACK')
    } catch {
      // No transaction was open: BEGIN IMMEDIATE itself was busy.
    }
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
}
database.close()
parentPort?.postMessage({ kind: 'done', inserted })

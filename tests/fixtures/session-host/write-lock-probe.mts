// Another process, as a second Host or a CLI would be, trying to start a write. Its arguments are
// the better-sqlite3 the test uses and the database; it prints `acquired` or the SQLite error code.
import type BetterSqlite3 from 'better-sqlite3'
import { createRequire } from 'node:module'

function isDatabaseConstructor(value: unknown): value is typeof BetterSqlite3 {
  return typeof value === 'function'
}

const [betterSqlitePath = '', databasePath = ''] = process.argv.slice(2)
const Database: unknown = createRequire(import.meta.url)(betterSqlitePath)
if (!isDatabaseConstructor(Database)) throw new Error('better-sqlite3 has no Database.')
const database = new Database(databasePath, { timeout: 0 })
try {
  database.exec('BEGIN IMMEDIATE')
  database.exec('ROLLBACK')
  process.stdout.write('acquired')
} catch (error) {
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
  process.stdout.write(String(code))
} finally {
  database.close()
}

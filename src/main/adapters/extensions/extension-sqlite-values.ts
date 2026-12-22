import type {
  ExtensionSqliteParams,
  ExtensionSqliteRow,
  ExtensionSqliteRunResult,
  ExtensionSqliteValue,
} from '@openwaggle/extension-sdk'

/** What better-sqlite3 binds: it refuses booleans and takes a Buffer, not a Uint8Array view. */
function bindable(value: ExtensionSqliteValue) {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  }
  return value
}

function isPositional(params: ExtensionSqliteParams): params is readonly ExtensionSqliteValue[] {
  return Array.isArray(params)
}

/** The arguments of a statement call: the positional values, or one object of named values. */
export function bindArguments(params: ExtensionSqliteParams | undefined) {
  if (params === undefined) return []
  if (isPositional(params)) return params.map(bindable)
  return [
    Object.fromEntries(Object.entries(params).map(([name, value]) => [name, bindable(value)])),
  ]
}

const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)
const MIN_SAFE_INTEGER_BIGINT = BigInt(Number.MIN_SAFE_INTEGER)

/** A number while it is exact, the decimal text past 2^53 (which JSON and Number cannot hold). */
function integerValue(value: bigint) {
  return value <= MAX_SAFE_INTEGER_BIGINT && value >= MIN_SAFE_INTEGER_BIGINT
    ? Number(value)
    : value.toString()
}

function columnValue(value: unknown) {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value
  if (typeof value === 'bigint') return integerValue(value)
  if (value instanceof Uint8Array) return new Uint8Array(value)
  throw new Error(`SQLite returned a ${typeof value} value the capability cannot carry.`)
}

function isRowObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One result row with every column a value the broker carries (blobs as `Uint8Array`). */
export function rowFromDatabase(raw: unknown) {
  if (!isRowObject(raw)) throw new Error('SQLite returned a row the capability cannot carry.')
  const row: Record<string, ExtensionSqliteValue> = {}
  for (const [column, value] of Object.entries(raw)) row[column] = columnValue(value)
  return row satisfies ExtensionSqliteRow
}

export function runResultFromDatabase(info: {
  readonly changes: number
  readonly lastInsertRowid: number | bigint
}) {
  return {
    changes: info.changes,
    lastInsertRowid:
      typeof info.lastInsertRowid === 'bigint'
        ? integerValue(info.lastInsertRowid)
        : info.lastInsertRowid,
  } satisfies ExtensionSqliteRunResult
}

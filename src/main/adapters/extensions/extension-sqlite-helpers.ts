import type {
  ExtensionSqliteParams,
  ExtensionSqliteRow,
  ExtensionSqliteRunResult,
  ExtensionSqliteValue,
} from '@openwaggle/extension-sdk'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type Database from 'better-sqlite3'
import type { ExtensionSqliteOwner } from '../../ports/extension-host-capabilities'
import { platformPath } from '../../platform/platform-services'
import { sha256 } from '../platform/hashing'

export const EXTENSION_SQLITE_DIRECTORY = 'extension-data'
export const EXTENSION_SQLITE_FILE_SUFFIX = '.sqlite'
const PROJECT_FOLDER_HASH_LENGTH = 16

/**
 * Statements an extension's database never runs. The file is the Host's to place (ADR 0097:
 * `openwaggle.sqlite` never accepts a path), so SQL that reaches another file or moves SQLite's
 * temporary files is refused before it is prepared.
 */
const REFUSED_SQL = [
  {
    pattern: /\b(?:attach|detach)\b/iu,
    message:
      'ATTACH and DETACH are not available: an extension database is one file the Host places.',
  },
  {
    pattern: /\bvacuum\b[^;]*\binto\b/iu,
    message: 'VACUUM INTO is not available: an extension database never writes to a path.',
  },
  {
    pattern: /\bpragma\b[^;]*\b(?:temp_store_directory|data_store_directory)\b/iu,
    message: 'Changing where SQLite keeps its files is not available.',
  },
] as const

/** Comments, quoted text and quoted names, which hold no keyword the statement runs. */
const QUOTED_OR_COMMENT =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/gu

/** The reason `sql` is refused, or `null` when it may run. */
export function refusedExtensionSqliteSql(sql: string) {
  const code = sql.replaceAll(QUOTED_OR_COMMENT, ' ')
  return REFUSED_SQL.find((refused) => refused.pattern.test(code))?.message ?? null
}

function folderName(extensionId: string) {
  if (!OPENWAGGLE_EXTENSION.PATTERNS.ID.test(extensionId)) {
    throw new Error(`"${extensionId}" is not a valid extension id.`)
  }
  return extensionId.replaceAll(/[^a-z0-9._-]/gu, '_')
}

/**
 * The folder of a package's databases under `root` (userData/extension-data): the extension id
 * for a global package, and a folder of the project's hash inside it for a project package, so
 * the two never share a file. Ids are validated, so no part can climb out of `root`.
 */
export function extensionSqliteFolder(root: string, owner: ExtensionSqliteOwner) {
  const path = platformPath()
  const base = path.join(root, folderName(owner.extensionId))
  if (owner.packageScope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) return base
  const project = sha256(owner.packageScope.projectPath, 'hex').slice(0, PROJECT_FOLDER_HASH_LENGTH)
  return path.join(base, `project-${project}`)
}

/** Lowercased, so `Notes` and `notes` are one file on every file system. */
export function extensionSqliteFileName(name: string) {
  return `${name.toLowerCase()}${EXTENSION_SQLITE_FILE_SUFFIX}`
}

/** The map key of a package: its id and scope. */
export function extensionSqliteOwnerKey(owner: ExtensionSqliteOwner) {
  return owner.packageScope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? `global\0${owner.extensionId}`
    : `project\0${owner.packageScope.projectPath}\0${owner.extensionId}`
}

/** One connection per (owner, name). Every `open` of it adds a handle; the last close ends it. */
export interface OpenExtensionDatabase {
  readonly ownerKey: string
  readonly name: string
  readonly nameKey: string
  readonly db: Database.Database
  /** The handle ids `open` returned for this connection and nobody has closed. */
  readonly handles: Set<string>
}

/**
 * The open connections of the Host's extension databases, and the handles that reach them. A
 * handle id is only ever valid for the owner it was issued to.
 */
export function makeExtensionSqliteConnections() {
  const connections = new Map<string, OpenExtensionDatabase>()
  const handles = new Map<string, OpenExtensionDatabase>()

  const nameSlot = (ownerKey: string, nameKey: string) => `${ownerKey}\n${nameKey}`
  const ownedBy = (owner: ExtensionSqliteOwner) => {
    const ownerKey = extensionSqliteOwnerKey(owner)
    return [...connections.values()].filter((database) => database.ownerKey === ownerKey)
  }
  const forget = (database: OpenExtensionDatabase) => {
    connections.delete(nameSlot(database.ownerKey, database.nameKey))
    for (const handleId of database.handles) handles.delete(handleId)
    database.handles.clear()
  }
  const addHandle = (database: OpenExtensionDatabase) => {
    const databaseId = crypto.randomUUID()
    database.handles.add(databaseId)
    handles.set(databaseId, database)
    return databaseId
  }
  const find = (owner: ExtensionSqliteOwner, databaseId: string) => {
    const database = handles.get(databaseId)
    return database?.ownerKey === extensionSqliteOwnerKey(owner) ? database : undefined
  }
  return { connections, handles, nameSlot, ownedBy, forget, addHandle, find }
}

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

import type Database from 'better-sqlite3'
import type { ExtensionSqliteOwner } from '../../ports/extension-sqlite-host'
import { extensionSqliteOwnerKey } from './extension-sqlite-paths'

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
  /** The connections by (owner, name), and the connection each handle id reaches. */
  const connections = new Map<string, OpenExtensionDatabase>()
  const handles = new Map<string, OpenExtensionDatabase>()

  const nameSlot = (ownerKey: string, nameKey: string) => `${ownerKey}\n${nameKey}`
  const ownedBy = (owner: ExtensionSqliteOwner) => {
    const ownerKey = extensionSqliteOwnerKey(owner)
    return [...connections.values()].filter((database) => database.ownerKey === ownerKey)
  }
  /** Drops a connection and every handle on it; the caller closes the connection itself. */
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

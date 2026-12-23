import { extensionSqliteDatabaseNameProblem } from '@openwaggle/extension-sdk/internal/broker-schemas-sqlite'
import type Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { appPaths } from '../../host-shell/app-paths'
import { ExtensionSqliteHostError } from '../../errors'
import {
  ExtensionSqliteHost,
  type ExtensionSqliteHostShape,
  type ExtensionSqliteOwner,
} from '../../ports/extension-host-capabilities'
import { platformPath } from '../../platform/platform-services'
import { privateDirectory } from '../../utils/private-directory'
import {
  extensionSqliteFileName,
  extensionSqliteFolder,
  extensionSqliteOwnerKey,
  EXTENSION_SQLITE_DIRECTORY,
} from './extension-sqlite-helpers'
import {
  makeExtensionSqliteConnections,
  type OpenExtensionDatabase,
} from './extension-sqlite-helpers'
import {
  getRow,
  migrateDatabase,
  queryRows,
  runStatement,
  runTransaction,
} from './extension-sqlite-operations'

type BetterSqliteDatabase = Database.Database
type DatabaseConstructor = typeof Database

const BUSY_TIMEOUT_MS = 5000
const PRIVATE_FILE_MODE = 0o600
const PRIVATE_DIRECTORY_MODE = 0o700
/** Open files one package may hold; a runaway loop of `open` calls would otherwise exhaust them. */
export const MAX_OPEN_EXTENSION_DATABASES = 16

export interface BetterSqliteExtensionSqliteHostOptions {
  /** `userData/extension-data`: every package's folder lives under it. */
  readonly root: string
  readonly fileSystem: FileSystem.FileSystem
  /** Loads better-sqlite3 on the first `open`, so a Host whose extensions never use SQLite never does. */
  readonly loadDatabase?: () => Promise<DatabaseConstructor>
}

async function loadBetterSqlite() {
  const loaded = await import('better-sqlite3')
  return loaded.default
}

function hostError(operation: string, cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause)
  const code: unknown = cause instanceof Error ? Reflect.get(cause, 'code') : undefined
  return new ExtensionSqliteHostError({
    operation,
    message: typeof code === 'string' ? `${code}: ${message}` : message,
    cause,
  })
}

function unknownDatabase(operation: string) {
  return new ExtensionSqliteHostError({
    operation,
    message: 'The database handle is unknown or closed. Open the database again.',
  })
}

function closeQuietly(database: OpenExtensionDatabase) {
  return Effect.try({ try: () => database.db.close(), catch: (cause) => cause }).pipe(
    Effect.catch(() => Effect.void),
  )
}

/** Creates the package's folders and file owner-only before SQLite opens it (the -wal and -shm files copy its mode). */
function preparePrivateFile(
  fs: FileSystem.FileSystem,
  root: string,
  folder: string,
  filePath: string,
) {
  const path = platformPath()
  return Effect.gen(function* () {
    yield* fs.makeDirectory(root, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
    // Each level from the root down: a package folder, and a project folder inside it.
    const levels = path.relative(root, folder).split(path.sep).filter(Boolean)
    let level = root
    yield* privateDirectory(level).pipe(Effect.provideService(FileSystem.FileSystem, fs))
    for (const part of levels) {
      level = path.join(level, part)
      yield* privateDirectory(level).pipe(Effect.provideService(FileSystem.FileSystem, fs))
    }
    yield* fs.writeFileString(filePath, '', { flag: 'a', mode: PRIVATE_FILE_MODE })
    if (process.platform !== 'win32') yield* fs.chmod(filePath, PRIVATE_FILE_MODE)
  })
}

function configureConnection(Connection: DatabaseConstructor, filePath: string) {
  const db = new Connection(filePath, { timeout: BUSY_TIMEOUT_MS })
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function makeBetterSqliteExtensionSqliteHost(
  options: BetterSqliteExtensionSqliteHostOptions,
) {
  const loadDatabase = options.loadDatabase ?? loadBetterSqlite
  let connection: Promise<DatabaseConstructor> | null = null
  const connectionConstructor = () =>
    (connection ??= loadDatabase().catch((error: unknown) => {
      connection = null
      throw error
    }))
  const { connections, handles, nameSlot, ownedBy, forget, addHandle, find } =
    makeExtensionSqliteConnections()
  const withDatabase = <T>(
    operation: string,
    input: { readonly owner: ExtensionSqliteOwner; readonly databaseId: string },
    body: (db: BetterSqliteDatabase) => T,
  ) =>
    Effect.suspend(() => {
      const database = find(input.owner, input.databaseId)
      return database === undefined
        ? Effect.fail(unknownDatabase(operation))
        : Effect.try({
            try: () => body(database.db),
            catch: (cause) => hostError(operation, cause),
          })
    })

  const open: ExtensionSqliteHostShape['open'] = ({ owner, name }) =>
    Effect.gen(function* () {
      // The name becomes a file name, so the adapter checks it itself and trusts no caller.
      const problem = extensionSqliteDatabaseNameProblem(name)
      if (problem !== true) {
        return yield* Effect.fail(
          new ExtensionSqliteHostError({
            operation: 'open',
            message: `"${name}" cannot name a database: ${problem}`,
          }),
        )
      }
      const ownerKey = extensionSqliteOwnerKey(owner)
      const nameKey = name.toLowerCase()
      const existing = connections.get(nameSlot(ownerKey, nameKey))
      if (existing !== undefined) return { databaseId: addHandle(existing), name }
      if (ownedBy(owner).length >= MAX_OPEN_EXTENSION_DATABASES) {
        return yield* Effect.fail(
          new ExtensionSqliteHostError({
            operation: 'open',
            message: `An extension may keep at most ${String(MAX_OPEN_EXTENSION_DATABASES)} databases open; close one first.`,
          }),
        )
      }
      const filePath = yield* Effect.try({
        try: () => {
          const folder = extensionSqliteFolder(options.root, owner)
          return { folder, filePath: platformPath().join(folder, extensionSqliteFileName(name)) }
        },
        catch: (cause) => hostError('open', cause),
      })
      yield* preparePrivateFile(
        options.fileSystem,
        options.root,
        filePath.folder,
        filePath.filePath,
      ).pipe(Effect.mapError((cause) => hostError('open', cause)))
      const Connection = yield* Effect.tryPromise({
        try: connectionConstructor,
        catch: (cause) => hostError('open', cause),
      })
      const db = yield* Effect.try({
        try: () => configureConnection(Connection, filePath.filePath),
        catch: (cause) => hostError('open', cause),
      })
      // Another `open` of the name may have finished while the files were prepared.
      const raced = connections.get(nameSlot(ownerKey, nameKey))
      if (raced !== undefined) {
        db.close()
        return { databaseId: addHandle(raced), name }
      }
      const database: OpenExtensionDatabase = { ownerKey, name, nameKey, db, handles: new Set() }
      connections.set(nameSlot(ownerKey, nameKey), database)
      return { databaseId: addHandle(database), name }
    })

  const closeAllForOwner: ExtensionSqliteHostShape['closeAllForOwner'] = (owner) =>
    Effect.suspend(() => {
      const owned = ownedBy(owner)
      for (const database of owned) forget(database)
      return Effect.forEach(owned, closeQuietly, { discard: true })
    })

  const host = ExtensionSqliteHost.of({
    open,
    query: (input) => withDatabase('query', input, (db) => queryRows(db, input.sql, input.params)),
    get: (input) => withDatabase('get', input, (db) => getRow(db, input.sql, input.params)),
    run: (input) => withDatabase('run', input, (db) => runStatement(db, input.sql, input.params)),
    transaction: (input) =>
      withDatabase('transaction', input, (db) => runTransaction(db, input.statements)),
    migrate: (input) =>
      withDatabase('migrate', input, (db) => migrateDatabase(db, input.migrations)),
    close: (input) =>
      Effect.suspend(() => {
        const database = find(input.owner, input.databaseId)
        if (database === undefined) return Effect.void
        // Only this handle ends. The connection stays for the others, and closes with the last.
        database.handles.delete(input.databaseId)
        handles.delete(input.databaseId)
        if (database.handles.size > 0) return Effect.void
        forget(database)
        return Effect.try({
          try: () => database.db.close(),
          catch: (cause) => hostError('close', cause),
        })
      }),
    closeAllForOwner,
  })

  const closeAll = Effect.suspend(() => {
    const open = [...connections.values()]
    connections.clear()
    handles.clear()
    return Effect.forEach(open, closeQuietly, { discard: true })
  })
  return { host, closeAll }
}

/** The Host's databases under `userData/extension-data`; open ones close when the runtime stops. */
export const BetterSqliteExtensionSqliteHostLive = Layer.effect(
  ExtensionSqliteHost,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const { host, closeAll } = makeBetterSqliteExtensionSqliteHost({
      root: platformPath().join(appPaths.userData(), EXTENSION_SQLITE_DIRECTORY),
      fileSystem,
    })
    yield* Effect.addFinalizer(() => closeAll)
    return host
  }),
)

import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../platform/platform-services.ts'

const OWNERSHIP_HANDOFF_RETRY_MS = 5
const OWNERSHIP_HANDOFF_TIMEOUT_MS = 1000
/** Fail at once on a held lock; the retry loop below owns the waiting. */
const NO_BUSY_TIMEOUT_MS = 0

export interface AcquireSessionHostOwnershipOptions {
  readonly timeoutMs?: number
}

export interface SessionHostOwnership {
  readonly targetPath: string
  readonly release: () => Promise<void>
}

/** The ownership `acquireSessionHostOwnership` took. */
export interface AcquiredSessionHostOwnership extends SessionHostOwnership {
  /** Runs `task` as the profile is released, while this process still owns it. */
  readonly beforeRelease: (task: () => Promise<void>) => void
}

/** Whether `error` is acquireSessionHostOwnership finding the profile owned by another Host. */
export function isSessionHostOwnershipHeld(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ELOCKED'
}

/*
 * Opened with better-sqlite3, the library of the Host's database connection, so a Host process
 * links one SQLite. A test runs this module in a plain Node child, so its one local import, the
 * platform services, names its file with its extension; the child installs the services itself.
 */
function tryAcquireOwnershipDatabase(ownershipPath: string) {
  const database = new Database(ownershipPath, { timeout: NO_BUSY_TIMEOUT_MS })
  try {
    // Exclusive locking mode retains the OS file lock across commits until this connection closes.
    // Unlike an mtime lease, a stopped JS event loop cannot lose it and process death releases it.
    database.exec(`
      PRAGMA locking_mode = EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS ownership (singleton INTEGER PRIMARY KEY CHECK (singleton = 1));
      COMMIT;
    `)
    return database
  } catch (cause) {
    database.close()
    if (cause instanceof Database.SqliteError && cause.code === 'SQLITE_BUSY') return null
    throw cause
  }
}

/**
 * Holds exclusive ownership independently of the canonical database, including during cutover.
 * The ownership file lives in private user data and must never be removed or replaced: successors
 * open the same inode and let SQLite prove that its previous OS lock has been released.
 */
export async function acquireSessionHostOwnership(
  targetPath: string,
  options: AcquireSessionHostOwnershipOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? OWNERSHIP_HANDOFF_TIMEOUT_MS
  const ownedDatabase = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(targetPath), { recursive: true })
      const deadline = performance.now() + timeoutMs
      let database = tryAcquireOwnershipDatabase(`${targetPath}.ownership.sqlite`)
      while (!database) {
        if (performance.now() >= deadline) {
          return yield* Effect.fail(
            Object.assign(new Error('Session Host ownership is already held.'), {
              code: 'ELOCKED',
            }),
          )
        }
        yield* Effect.sleep(OWNERSHIP_HANDOFF_RETRY_MS)
        database = tryAcquireOwnershipDatabase(`${targetPath}.ownership.sqlite`)
      }
      return database
    }),
  )
  const releaseTasks: (() => Promise<void>)[] = []
  let releasePromise: Promise<void> | null = null
  const acquired: AcquiredSessionHostOwnership = {
    targetPath,
    beforeRelease: (task) => {
      releaseTasks.push(task)
    },
    release: () => {
      releasePromise ??= Promise.allSettled(releaseTasks.map((task) => task())).then(() => {
        ownedDatabase.close()
      })
      return releasePromise
    },
  }
  return acquired
}

/**
 * Whether a process holds the profile's ownership lock now, without taking it: a read needs
 * SQLite's shared lock, which the owner's exclusive lock refuses at once. With no owner the read
 * holds a shared lock for that one statement, and closing releases it, so a Host starting
 * meanwhile retries its acquisition as it would for a handoff. A file that does not exist has no
 * owner. A Session Host restart kills a Host only while this is true (ADR 0110).
 */
export function isSessionHostOwnershipLockHeld(targetPath: string) {
  let database: Database.Database
  try {
    database = new Database(`${targetPath}.ownership.sqlite`, {
      readonly: true,
      fileMustExist: true,
      timeout: NO_BUSY_TIMEOUT_MS,
    })
  } catch (cause) {
    if (cause instanceof Database.SqliteError && cause.code === 'SQLITE_CANTOPEN') return false
    throw cause
  }
  try {
    database.prepare('SELECT count(*) FROM sqlite_master').get()
    return false
  } catch (cause) {
    if (cause instanceof Database.SqliteError && cause.code === 'SQLITE_BUSY') return true
    throw cause
  } finally {
    database.close()
  }
}

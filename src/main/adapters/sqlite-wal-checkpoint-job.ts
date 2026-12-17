/**
 * The WAL checkpoint worker's contract (sqlite-wal-checkpoint-worker-entry.ts): the job the Host
 * hands it as `workerData`, the replies it posts back, and the message that stops it. It imports
 * nothing but the package resolver (`node:module`), so neither side bundles a schema library.
 */
import { resolvePackage } from './platform/package-resolution'

/** The file the main build emits the checkpoint worker entry to, beside the main bundle. */
export const SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME = 'sqlite-wal-checkpoint-worker-entry.js'

/** The one message the Host sends the worker: close the connection and exit. */
export const WAL_CHECKPOINT_CLOSE_MESSAGE = 'close'

export interface WalCheckpointJob {
  readonly databasePath: string
  readonly intervalMs: number
  /**
   * The better-sqlite3 module the Host itself loads, so both connections share one SQLite library
   * and its file locks. Two SQLite copies in one process would not see each other's POSIX locks.
   */
  readonly betterSqlitePath: string
}

/** The better-sqlite3 module that code in `fromFile` loads, which the worker must load too. */
export function betterSqlitePathFrom(fromFile: string) {
  return resolvePackage('better-sqlite3', fromFile)
}

function isPath(value: unknown) {
  return typeof value === 'string' && value.length > 0
}

/**
 * Checks the `workerData` the checkpoint worker receives: it crosses a thread boundary untyped.
 * Plain checks rather than Effect Schema, so the worker bundles no schema library.
 */
export function isWalCheckpointJob(value: unknown): value is WalCheckpointJob {
  if (typeof value !== 'object' || value === null) return false
  return (
    'databasePath' in value &&
    isPath(value.databasePath) &&
    'betterSqlitePath' in value &&
    isPath(value.betterSqlitePath) &&
    'intervalMs' in value &&
    typeof value.intervalMs === 'number' &&
    Number.isSafeInteger(value.intervalMs) &&
    value.intervalMs > 0
  )
}

/**
 * What the worker posts: `ready` once its first checkpoint ran (with the pages it moved into the
 * database), or `failed` when it could not start or a later checkpoint failed. It then stops.
 */
export type WalCheckpointReply =
  | { readonly type: 'ready'; readonly pages: number }
  | { readonly type: 'failed'; readonly error: string }

/** A checkpoint worker's message, checked, or `undefined` for anything else. */
export function walCheckpointReply(value: unknown) {
  if (typeof value !== 'object' || value === null || !('type' in value)) return undefined
  if (value.type === 'ready' && 'pages' in value && typeof value.pages === 'number') {
    return { type: 'ready', pages: value.pages } satisfies WalCheckpointReply
  }
  if (value.type === 'failed' && 'error' in value && typeof value.error === 'string') {
    return { type: 'failed', error: value.error } satisfies WalCheckpointReply
  }
  return undefined
}

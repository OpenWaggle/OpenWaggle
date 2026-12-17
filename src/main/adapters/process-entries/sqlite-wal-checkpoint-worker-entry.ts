/**
 * The WAL checkpoint worker (#357). The main build emits it beside the main bundle as
 * `SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME` (scripts/vite/main-worker-entries.ts), and
 * sqlite-wal-checkpoint-background.ts starts it by path with one `WalCheckpointJob` as `workerData`.
 *
 * It opens its own connection with the Host's better-sqlite3 build, runs a PASSIVE checkpoint,
 * which never waits for the writer, posts `ready`, and repeats every `intervalMs` until the Host
 * sends `WAL_CHECKPOINT_CLOSE_MESSAGE`. A failure posts `failed` and checkpoints no more.
 */
import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import {
  isWalCheckpointJob,
  WAL_CHECKPOINT_CLOSE_MESSAGE,
  type WalCheckpointReply,
} from '../sqlite-wal-checkpoint-job'

/** The part of a better-sqlite3 connection the worker calls. */
interface CheckpointDatabase {
  pragma(source: string): unknown
  close(): unknown
}

type CheckpointDatabaseConstructor = new (
  filename: string,
  options: { readonly fileMustExist: boolean },
) => CheckpointDatabase

// better-sqlite3's export is checked only for being a constructor: the worker loads the module the
// Host loaded, by its resolved path, and the check is plain so the worker bundles no library.
function isDatabaseConstructor(value: unknown): value is CheckpointDatabaseConstructor {
  return typeof value === 'function'
}

function loadDatabaseConstructor(betterSqlitePath: string) {
  const loaded: unknown = createRequire(__filename)(betterSqlitePath)
  if (!isDatabaseConstructor(loaded)) {
    throw new Error('The WAL checkpoint worker could not load better-sqlite3.')
  }
  return loaded
}

/** The pages one PASSIVE checkpoint moved into the database file. */
function checkpoint(database: CheckpointDatabase) {
  const rows = database.pragma('wal_checkpoint(PASSIVE)')
  const result: unknown = Array.isArray(rows) ? rows[0] : undefined
  if (typeof result !== 'object' || result === null || !('checkpointed' in result)) return 0
  return typeof result.checkpointed === 'number' ? result.checkpointed : 0
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error)
}

function startWalCheckpointWorker() {
  const port = parentPort
  if (port === null) throw new Error('The WAL checkpoint worker runs only as a worker thread.')
  const reply = (message: WalCheckpointReply) => port.postMessage(message)
  let database: CheckpointDatabase | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  port.on('message', (message: unknown) => {
    if (message !== WAL_CHECKPOINT_CLOSE_MESSAGE) return
    clearInterval(timer)
    try {
      database?.close()
    } finally {
      port.close()
    }
  })
  try {
    if (!isWalCheckpointJob(workerData)) {
      throw new Error('The WAL checkpoint worker received an invalid job.')
    }
    const Database = loadDatabaseConstructor(workerData.betterSqlitePath)
    const connection = new Database(workerData.databasePath, { fileMustExist: true })
    database = connection
    reply({ type: 'ready', pages: checkpoint(connection) })
    timer = setInterval(() => {
      try {
        checkpoint(connection)
      } catch (error) {
        clearInterval(timer)
        reply({ type: 'failed', error: errorMessage(error) })
      }
    }, workerData.intervalMs)
  } catch (error) {
    reply({ type: 'failed', error: errorMessage(error) })
  }
}

startWalCheckpointWorker()

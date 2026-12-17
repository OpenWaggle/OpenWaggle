import * as SqlClient from 'effect/sql/SqlClient'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { AppDatabase } from '../services/database-service'
import { processEntryPaths } from './process-entries/process-entry-paths'
import { startWorkerThread } from './process-entries/worker-thread-launcher'
import {
  betterSqlitePathFrom,
  WAL_CHECKPOINT_CLOSE_MESSAGE,
  walCheckpointReply,
  type WalCheckpointJob,
  type WalCheckpointReply,
} from './sqlite-wal-checkpoint-job'

const logger = createLogger('sqlite-wal-checkpoint')

/** SQLite's default: the connection checkpoints itself once the WAL holds this many pages. */
export const SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES = 1_000
export const WAL_CHECKPOINT_INTERVAL_MS = 1_000
const WAL_CHECKPOINT_READY_TIMEOUT_MS = 10_000
/** How long the worker gets to close its connection on request before it is stopped anyway. */
const WAL_CHECKPOINT_CLOSE_TIMEOUT_MS = 1_000

/**
 * Asks the worker to close its connection, waits for it to exit (at most `timeoutMs`), then stops
 * it. Terminating at once would drop the request unread and leave closing the connection to
 * better-sqlite3's thread cleanup.
 */
function closeWorker(worker: WalCheckpointWorkerPort, timeoutMs: number, exited: boolean) {
  if (exited) return worker.terminate()
  return new Promise<void>((resolve) => {
    const deadline = setTimeout(resolve, timeoutMs)
    worker.on('exit', () => {
      clearTimeout(deadline)
      resolve()
    })
    worker.postMessage(WAL_CHECKPOINT_CLOSE_MESSAGE)
  }).then(() => worker.terminate())
}

/** A started worker: `stop` asks it to close its connection, then stops it (`closeWorker`). */
interface StartedWorker {
  readonly stop: () => Promise<unknown>
}

export interface WalCheckpointWorkerPort {
  on(event: 'message', listener: (message: unknown) => void): this
  on(event: 'error', listener: (error: Error) => void): this
  on(event: 'exit', listener: (code: number) => void): this
  postMessage(message: typeof WAL_CHECKPOINT_CLOSE_MESSAGE): void
  terminate(): Promise<number>
}

export type WalCheckpointWorkerFactory = (input: {
  readonly databasePath: string
  readonly intervalMs: number
}) => WalCheckpointWorkerPort

/**
 * Starts the checkpoint worker entry at `entryPath` (sqlite-wal-checkpoint-worker-entry.ts, as the
 * main build emits it). The worker opens its own connection with the same better-sqlite3 build as
 * the Host, so both connections share one SQLite library and its file locks: two SQLite copies in
 * one process would not see each other's POSIX locks.
 */
export function walCheckpointWorkerFactory(entryPath: string) {
  const create: WalCheckpointWorkerFactory = (input) =>
    startWorkerThread(entryPath, {
      workerData: {
        ...input,
        betterSqlitePath: betterSqlitePathFrom(__filename),
      } satisfies WalCheckpointJob,
    })
  return create
}

/** The checkpoint entry the main build emits beside the main bundle (process-entries/). */
const createCheckpointWorker = walCheckpointWorkerFactory(
  processEntryPaths.sqliteWalCheckpointWorker(),
)

function decodeMessage(value: unknown) {
  return (walCheckpointReply(value) ?? {
    type: 'failed',
    error: 'The WAL checkpoint worker sent an unknown message.',
  }) satisfies WalCheckpointReply
}

function setAutocheckpoint(sql: SqlClient.SqlClient, pages: number) {
  return sql.unsafe(`PRAGMA wal_autocheckpoint = ${String(pages)}`).pipe(Effect.asVoid)
}

/**
 * Starts the worker and resolves once its first checkpoint succeeded, or with the reason it could
 * not start. Later failures are reported through `onFailure`, at most once.
 */
function startWorker(input: {
  readonly factory: WalCheckpointWorkerFactory
  readonly databasePath: string
  readonly intervalMs: number
  readonly closeTimeoutMs: number
  readonly onFailure: (reason: string) => void
}) {
  return Effect.callback<StartedWorker, Error>((resume) => {
    let worker: WalCheckpointWorkerPort
    try {
      worker = input.factory({ databasePath: input.databasePath, intervalMs: input.intervalMs })
    } catch (error) {
      // Resolving better-sqlite3 or creating the thread can throw before the worker exists.
      resume(Effect.fail(new Error(`The WAL checkpoint worker could not start: ${String(error)}`)))
      return
    }
    let ready = false
    let failed = false
    let exited = false
    const stop = () => closeWorker(worker, input.closeTimeoutMs, exited)
    const fail = (reason: string) => {
      if (failed) return
      failed = true
      if (ready) {
        input.onFailure(reason)
        return
      }
      // A worker that failed after opening its connection still gets to close it.
      void stop()
      resume(Effect.fail(new Error(reason)))
    }
    const deadline = setTimeout(
      () => fail('The WAL checkpoint worker did not start in time.'),
      WAL_CHECKPOINT_READY_TIMEOUT_MS,
    )
    worker.on('message', (value) => {
      const message = decodeMessage(value)
      if (message.type === 'failed') {
        clearTimeout(deadline)
        fail(message.error)
        return
      }
      if (ready) return
      ready = true
      clearTimeout(deadline)
      resume(Effect.succeed({ stop }))
    })
    worker.on('error', (error) => {
      clearTimeout(deadline)
      fail(error.message)
    })
    worker.on('exit', (code) => {
      exited = true
      clearTimeout(deadline)
      fail(`The WAL checkpoint worker exited with code ${String(code)}.`)
    })
    return Effect.sync(() => {
      clearTimeout(deadline)
      failed = true
      void stop()
    })
  })
}

/**
 * Host-owned: moves SQLite's WAL checkpoints off the Host's event loop (#357).
 *
 * better-sqlite3 runs on the main thread, and SQLite checkpoints inside the commit that grows the
 * WAL past 1,000 pages. On a 2 GB database that commit took 200 to 500 ms, most often the large
 * snapshot commit at Run settlement. The Host's connection stops checkpointing itself, and a
 * worker thread with its own connection runs a PASSIVE checkpoint every second. If the worker
 * cannot start, or stops later, the connection checkpoints itself again, as before. It never fails.
 */
export function runWalCheckpointBackground(
  options: {
    readonly factory?: WalCheckpointWorkerFactory
    readonly intervalMs?: number
    readonly closeTimeoutMs?: number
  } = {},
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { path: databasePath } = yield* AppDatabase
    if (databasePath === ':memory:') return
    let stopping = false
    const restoreAutocheckpoint = (reason: string) => {
      if (stopping) return
      logger.warn('WAL checkpoint worker stopped; the Host checkpoints on commit again', {
        reason,
      })
      Effect.runFork(
        setAutocheckpoint(sql, SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES).pipe(Effect.ignore),
      )
    }
    const started = yield* Effect.result(
      Effect.acquireRelease(
        startWorker({
          factory: options.factory ?? createCheckpointWorker,
          databasePath,
          intervalMs: options.intervalMs ?? WAL_CHECKPOINT_INTERVAL_MS,
          closeTimeoutMs: options.closeTimeoutMs ?? WAL_CHECKPOINT_CLOSE_TIMEOUT_MS,
          onFailure: restoreAutocheckpoint,
        }),
        (worker) =>
          Effect.gen(function* () {
            stopping = true
            yield* setAutocheckpoint(sql, SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES).pipe(
              Effect.ignore,
            )
            yield* Effect.promise(() => worker.stop())
          }),
      ),
    )
    if (started._tag === 'Failure') {
      logger.warn('WAL checkpoints stay on the Host thread', { reason: started.failure.message })
      return
    }
    yield* setAutocheckpoint(sql, 0)
    logger.info('WAL checkpoints run on a worker thread')
  }).pipe(
    // The first Host service: nothing here may keep the Host from starting.
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('WAL checkpoints stay on the Host thread', { cause: Cause.pretty(cause) })
      }),
    ),
  )
}

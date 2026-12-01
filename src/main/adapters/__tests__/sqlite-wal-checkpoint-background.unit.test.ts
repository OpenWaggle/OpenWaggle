import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from '../../services/database-service'
import { isWalCheckpointJob } from '../sqlite-wal-checkpoint-job'
import {
  runWalCheckpointBackground,
  SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES,
  walCheckpointWorkerFactory,
  type WalCheckpointWorkerPort,
} from '../sqlite-wal-checkpoint-background'

class FakeWorker extends EventEmitter implements WalCheckpointWorkerPort {
  readonly posted: string[] = []
  /** What the worker sends once it is created. */
  private readonly firstMessage: unknown

  /** Whether the worker exits when asked to close, as the real one does. */
  private readonly exitsOnClose: boolean

  constructor(firstMessage: unknown, exitsOnClose = true) {
    super()
    this.firstMessage = firstMessage
    this.exitsOnClose = exitsOnClose
  }
  start() {
    setTimeout(() => this.emit('message', this.firstMessage), 0)
    return this
  }
  terminated = false
  postMessage(message: 'close') {
    this.posted.push(message)
    if (this.exitsOnClose) setTimeout(() => this.emit('exit', 0), 0)
  }
  terminate() {
    this.terminated = true
    return Promise.resolve(0)
  }
}

let temporaryRoot = ''

afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
  temporaryRoot = ''
})

async function databaseLayer() {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-wal-checkpoint-'))
  const filename = path.join(temporaryRoot, 'host.sqlite')
  return Layer.merge(
    SqliteClient.layer({ filename }),
    Layer.succeed(AppDatabase, { path: filename }),
  )
}

function autocheckpoint() {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const [row] = yield* sql<{ readonly wal_autocheckpoint: number }>`PRAGMA wal_autocheckpoint`
    return row?.wal_autocheckpoint
  })
}

/** Runs the background start in a scope the test closes, and reports the setting meanwhile. */
function withBackground<A>(
  worker: FakeWorker,
  during: (scope: Scope.Closeable) => Effect.Effect<A, unknown, SqlClient.SqlClient>,
  closeTimeoutMs?: number,
) {
  return Effect.gen(function* () {
    const scope = yield* Scope.make()
    yield* runWalCheckpointBackground({
      factory: () => worker.start(),
      ...(closeTimeoutMs === undefined ? {} : { closeTimeoutMs }),
    }).pipe(Scope.provide(scope))
    return yield* during(scope)
  })
}

describe('WAL checkpoint background', () => {
  it('stops the Host connection checkpointing once the worker is ready', async () => {
    const worker = new FakeWorker({ type: 'ready', pages: 0 })
    const layer = await databaseLayer()

    const result = await Effect.runPromise(
      withBackground(worker, (scope) =>
        Effect.gen(function* () {
          const whileRunning = yield* autocheckpoint()
          yield* Scope.close(scope, Exit.void)
          return { whileRunning, afterStop: yield* autocheckpoint() }
        }),
      ).pipe(Effect.provide(layer)),
    )

    expect(result).toEqual({
      whileRunning: 0,
      afterStop: SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES,
    })
    expect(worker.posted).toEqual(['close'])
    expect(worker.terminated).toBe(true)
  })

  it('lets the worker close its connection before stopping it', async () => {
    const order: string[] = []
    const closing = new FakeWorker({ type: 'ready', pages: 0 })
    closing.on('exit', () => order.push('exit'))
    const terminate = closing.terminate.bind(closing)
    closing.terminate = () => {
      order.push('terminate')
      return terminate()
    }
    const layer = await databaseLayer()

    await Effect.runPromise(
      withBackground(closing, (scope) => Scope.close(scope, Exit.void)).pipe(Effect.provide(layer)),
    )

    expect(order).toEqual(['exit', 'terminate'])
  })

  it('stops a worker that does not exit when asked to close', async () => {
    const stuck = new FakeWorker({ type: 'ready', pages: 0 }, false)
    const layer = await databaseLayer()

    await Effect.runPromise(
      withBackground(stuck, (scope) => Scope.close(scope, Exit.void), 10).pipe(
        Effect.provide(layer),
      ),
    )

    expect(stuck.posted).toEqual(['close'])
    expect(stuck.terminated).toBe(true)
  })

  it('stops the Host with the checkpoint entry missing, checkpointing on commit as before', async () => {
    const layer = await databaseLayer()

    const setting = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* runWalCheckpointBackground({
            factory: walCheckpointWorkerFactory(path.join(temporaryRoot, 'missing-entry.js')),
          })
          return yield* autocheckpoint()
        }),
      ).pipe(Effect.provide(layer)),
    )

    expect(setting).toBe(SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES)
  })

  it('keeps checkpointing on commit when the worker cannot start', async () => {
    const worker = new FakeWorker({ type: 'failed', error: 'no native module' })
    const layer = await databaseLayer()

    const setting = await Effect.runPromise(
      withBackground(worker, () => autocheckpoint()).pipe(Effect.provide(layer)),
    )

    expect(setting).toBe(SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES)
    // A worker that failed after opening its connection is still asked to close it.
    await vi.waitFor(() => expect(worker.terminated).toBe(true))
    expect(worker.posted).toEqual(['close'])
  })

  it('stops at once a worker that already exited, without waiting for it to close', async () => {
    const worker = new FakeWorker({ type: 'ready', pages: 0 })
    const layer = await databaseLayer()
    const started = Date.now()

    await Effect.runPromise(
      withBackground(
        worker,
        (scope) =>
          Effect.gen(function* () {
            worker.emit('exit', 1)
            yield* Scope.close(scope, Exit.void)
          }),
        60_000,
      ).pipe(Effect.provide(layer)),
    )

    expect(worker.posted).toEqual([])
    expect(worker.terminated).toBe(true)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('checkpoints on commit again when the worker stops later', async () => {
    const worker = new FakeWorker({ type: 'ready', pages: 0 })
    const layer = await databaseLayer()

    const setting = await Effect.runPromise(
      withBackground(worker, () =>
        Effect.gen(function* () {
          worker.emit('exit', 1)
          yield* Effect.sleep('20 millis')
          return yield* autocheckpoint()
        }),
      ).pipe(Effect.provide(layer)),
    )

    expect(setting).toBe(SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES)
  })

  it('keeps checkpointing on commit, and lets the Host start, when the worker cannot be created', async () => {
    const layer = await databaseLayer()

    const setting = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        yield* runWalCheckpointBackground({
          factory: () => {
            throw new Error("Cannot find module 'better-sqlite3'")
          },
        }).pipe(Scope.provide(scope))
        return yield* autocheckpoint()
      }).pipe(Effect.provide(layer)),
    )

    expect(setting).toBe(SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES)
  })

  it('keeps checkpointing on commit when the worker sends a message it does not know', async () => {
    const worker = new FakeWorker({ type: 'ready' })
    const layer = await databaseLayer()

    const setting = await Effect.runPromise(
      withBackground(worker, () => autocheckpoint()).pipe(Effect.provide(layer)),
    )

    expect(setting).toBe(SQLITE_DEFAULT_WAL_AUTOCHECKPOINT_PAGES)
    await vi.waitFor(() => expect(worker.terminated).toBe(true))
  })

  // The real entry, built, checkpoints a real database in
  // scripts/__tests__/sqlite-wal-checkpoint-worker-entry.integration.test.ts.
  it("starts the checkpoint entry by path with a job naming the Host's better-sqlite3", async () => {
    vi.resetModules()
    const started: { entryPath: string; workerData: unknown }[] = []
    vi.doMock('node:worker_threads', () => ({
      Worker: class extends FakeWorker {
        constructor(entryPath: string, options: { readonly workerData: unknown }) {
          super({ type: 'failed', error: 'stopped' })
          started.push({ entryPath, workerData: options.workerData })
          this.start()
        }
      },
    }))
    try {
      const background = await import('../sqlite-wal-checkpoint-background')
      const entryPath = path.join('/app', 'out', 'main', 'sqlite-wal-checkpoint-worker-entry.js')
      const layer = await databaseLayer()

      await Effect.runPromise(
        Effect.scoped(
          background.runWalCheckpointBackground({
            factory: background.walCheckpointWorkerFactory(entryPath),
            intervalMs: 250,
          }),
        ).pipe(Effect.provide(layer)),
      )

      expect(started).toHaveLength(1)
      expect(started[0]?.entryPath).toBe(entryPath)
      expect(isWalCheckpointJob(started[0]?.workerData)).toBe(true)
      expect(started[0]?.workerData).toMatchObject({
        databasePath: path.join(temporaryRoot, 'host.sqlite'),
        intervalMs: 250,
      })
    } finally {
      vi.doUnmock('node:worker_threads')
      vi.resetModules()
    }
  })
})

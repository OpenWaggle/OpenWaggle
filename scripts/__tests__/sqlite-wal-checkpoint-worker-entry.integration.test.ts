import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import {
  runWalCheckpointBackground,
  walCheckpointWorkerFactory,
} from '../../src/main/adapters/sqlite-wal-checkpoint-background'
import { betterSqlitePathFrom } from '../../src/main/adapters/sqlite-wal-checkpoint-job'
import { AppDatabase } from '../../src/main/services/database-service'
import * as SqliteClient from '../../src/main/services/sqlite-client'
import { assertWalCheckpointWorkerEntryCheckpoints } from '../native-wal-heic-probe'
import {
  buildMainWorkerEntry,
  SQLITE_WAL_CHECKPOINT_WORKER_ENTRY,
} from '../vite/main-worker-entries'

const PAGES_WRITTEN = 1_500
const PAGE_SIZED_BLOB = 4_000
const CHECKPOINT_INTERVAL_MS = 50
const WAIT_FOR_WORKER_MS = 2_000

/** The checkpoint worker entry as the app build emits it, started by path as the Host starts it. */
let outDir = ''
let entryPath = ''
let temporaryRoot = ''

beforeAll(async () => {
  await fs.mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await fs.mkdtemp(path.resolve('.tmp', 'wal-checkpoint-entry-'))
  await buildMainWorkerEntry(SQLITE_WAL_CHECKPOINT_WORKER_ENTRY, outDir)
  entryPath = path.join(outDir, SQLITE_WAL_CHECKPOINT_WORKER_ENTRY.fileName)
}, 120_000)

afterAll(async () => {
  await fs.rm(outDir, { recursive: true, force: true })
})

afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
})

it('checkpoints the WAL on a worker thread instead of in the committing call', async () => {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-wal-checkpoint-worker-'))
  const filename = path.join(temporaryRoot, 'host.sqlite')
  const layer = Layer.merge(
    SqliteClient.layer({ filename }),
    Layer.succeed(AppDatabase, { path: filename }),
  )

  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe('PRAGMA journal_mode = WAL')
        yield* sql.unsafe('CREATE TABLE pages (body BLOB NOT NULL)')
        yield* runWalCheckpointBackground({
          factory: walCheckpointWorkerFactory(entryPath),
          intervalMs: CHECKPOINT_INTERVAL_MS,
        })
        const blob = new Uint8Array(PAGE_SIZED_BLOB)
        yield* sql.withTransaction(
          Effect.forEach(
            Array.from({ length: PAGES_WRITTEN }),
            () => sql`INSERT INTO pages (body) VALUES (${blob})`,
            { discard: true },
          ),
        )
        // The Host connection no longer checkpoints in the commit above.
        const [setting] = yield* sql<{ readonly wal_autocheckpoint: number }>`
          PRAGMA wal_autocheckpoint
        `
        yield* Effect.sleep(WAIT_FOR_WORKER_MS)
        // The worker checkpointed every frame, so this write starts the WAL over.
        yield* sql`INSERT INTO pages (body) VALUES (${blob})`
        const [afterWorker] = yield* sql<{ readonly log: number }>`
          PRAGMA wal_checkpoint(PASSIVE)
        `
        return { autocheckpoint: setting?.wal_autocheckpoint, walFrames: afterWorker?.log }
      }).pipe(Effect.provide(layer)),
    ),
  )

  expect(result.autocheckpoint).toBe(0)
  expect(result.walFrames).toBeLessThan(10)
})

// What packaged-app:smoke runs from app.asar: a PASSIVE checkpoint that moves pages, then a close.
it('passes the packaged probe on a WAL database left with frames', async () => {
  await assertWalCheckpointWorkerEntryCheckpoints(
    entryPath,
    betterSqlitePathFrom(path.join(outDir, 'index.js')),
  )
})

it('answers a job it cannot trust with a failure, opening nothing', async () => {
  const worker = new Worker(entryPath, { workerData: { databasePath: '/nowhere', intervalMs: 0 } })
  const reply = await new Promise((resolve) => worker.once('message', resolve))
  await worker.terminate()

  expect(reply).toEqual({
    type: 'failed',
    error: 'The WAL checkpoint worker received an invalid job.',
  })
})

it('answers a database it cannot open with the reason, so the Host keeps checkpointing itself', async () => {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-wal-checkpoint-missing-'))
  const worker = new Worker(entryPath, {
    workerData: {
      databasePath: path.join(temporaryRoot, 'missing.sqlite'),
      intervalMs: CHECKPOINT_INTERVAL_MS,
      betterSqlitePath: betterSqlitePathFrom(path.join(outDir, 'index.js')),
    },
  })
  const reply = await new Promise((resolve) => worker.once('message', resolve))
  await worker.terminate()

  expect(reply).toMatchObject({ type: 'failed', error: 'unable to open database file' })
})

// Stand-in entries for the probe's failure branches: each is a file on disk, started by path.
it.each([
  [
    'a checkpoint that moved nothing',
    "p.postMessage({ type: 'ready', pages: 0 })",
    'unexpected reply',
  ],
  ['a failure', "p.postMessage({ type: 'failed', error: 'locked' })", 'unexpected reply'],
  ['an exit before close', 'process.exit(3)', 'exited with code 3 before closing'],
  ['silence', 'setInterval(() => {}, 1000)', 'did not checkpoint and close within 300 ms'],
])('fails the packaged probe on %s', async (_case, body, message) => {
  const fake = path.join(outDir, `fake-${String(message.length)}.cjs`)
  await fs.writeFile(fake, `const p = require('node:worker_threads').parentPort\n${body}\n`)

  await expect(
    assertWalCheckpointWorkerEntryCheckpoints(
      fake,
      betterSqlitePathFrom(path.join(outDir, 'index.js')),
      300,
    ),
  ).rejects.toThrow(message)
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  runWalCheckpointBackground,
  walCheckpointWorkerFactory,
} from '../../src/main/adapters/sqlite-wal-checkpoint-background'
import { AppDatabase } from '../../src/main/services/database-service'
import * as SqliteClient from '../../src/main/services/sqlite-client'
import { walCheckpointProgress } from '../test-support/sqlite-wal-index'
import {
  buildMainWorkerEntry,
  SQLITE_WAL_CHECKPOINT_WORKER_ENTRY,
} from '../vite/main-worker-entries'

const PAGES_WRITTEN = 1_500
const PAGE_SIZED_BLOB = 4_000
const CHECKPOINT_INTERVAL_MS = 50
const WORKER_CHECKPOINT_DEADLINE_MS = 20_000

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
        // Until a checkpoint has copied every frame, and the Host no longer checkpoints.
        yield* Effect.promise(() =>
          vi.waitFor(
            async () => {
              const { frames, backfilled } = await walCheckpointProgress(filename)
              expect(frames).toBeGreaterThanOrEqual(PAGES_WRITTEN)
              expect(backfilled).toBe(frames)
            },
            { timeout: WORKER_CHECKPOINT_DEADLINE_MS, interval: CHECKPOINT_INTERVAL_MS },
          ),
        )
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

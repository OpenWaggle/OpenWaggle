import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { betterSqlitePathFrom } from '../../src/main/adapters/sqlite-wal-checkpoint-job'
import { assertWalCheckpointWorkerEntryCheckpoints } from '../native-wal-heic-probe'
import {
  buildMainWorkerEntry,
  SQLITE_WAL_CHECKPOINT_WORKER_ENTRY,
} from '../vite/main-worker-entries'

/**
 * How the WAL checkpoint entry and the packaged probe of it fail: the real entry on a job it cannot
 * trust or a database it cannot open, and the probe on stand-in entries. The working paths are in
 * sqlite-wal-checkpoint-worker-entry.integration.test.ts (a background checkpoint) and
 * main-worker-entries.integration.test.ts (the probe's checkpoint stage).
 */
const CHECKPOINT_INTERVAL_MS = 50
let outDir = ''
let entryPath = ''
let temporaryRoot = ''

beforeAll(async () => {
  await fs.mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await fs.mkdtemp(path.resolve('.tmp', 'wal-checkpoint-failures-'))
  await buildMainWorkerEntry(SQLITE_WAL_CHECKPOINT_WORKER_ENTRY, outDir)
  entryPath = path.join(outDir, SQLITE_WAL_CHECKPOINT_WORKER_ENTRY.fileName)
}, 120_000)

afterAll(async () => {
  await fs.rm(outDir, { recursive: true, force: true })
})

afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
  temporaryRoot = ''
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

it('answers a job it cannot trust with a failure, opening nothing', async () => {
  const worker = new Worker(entryPath, { workerData: { databasePath: '/nowhere', intervalMs: 0 } })
  const reply = await new Promise((resolve) => worker.once('message', resolve))
  await worker.terminate()

  expect(reply).toEqual({
    type: 'failed',
    error: 'The WAL checkpoint worker received an invalid job.',
  })
})

// Stand-in entries for the probe's failure branches (tests/fixtures/wal-checkpoint-worker/entries).
const STAND_IN_ENTRIES = path.resolve('tests/fixtures/wal-checkpoint-worker/entries')

it.each([
  ['a checkpoint that moved nothing', 'moved-nothing.cjs', 'unexpected reply'],
  ['a failure', 'failed.cjs', 'unexpected reply'],
  ['an exit before close', 'exits.cjs', 'exited with code 3 before closing'],
  ['silence', 'silent.cjs', 'did not checkpoint and close within 300 ms'],
])('fails the packaged probe on %s', async (_case, entry, message) => {
  await expect(
    assertWalCheckpointWorkerEntryCheckpoints(
      path.join(STAND_IN_ENTRIES, entry),
      betterSqlitePathFrom(path.join(outDir, 'index.js')),
      300,
    ),
  ).rejects.toThrow(message)
})

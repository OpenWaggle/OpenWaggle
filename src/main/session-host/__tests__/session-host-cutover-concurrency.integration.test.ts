import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type ConcurrentSessionWriterData,
  SESSION_HOST_SCRIPT,
} from '../../test-support/script-fixtures'
import { openHostSqliteDatabase } from '../host-sqlite-database'
import { runSessionHostCutover } from '../session-host-cutover'
import { fakeEmbeddingModel, seedLegacyDatabase } from './session-host-cutover-test-support'

function waitForWorkerMessage<T>(worker: Worker, kind: string) {
  return new Promise<T>((resolve, reject) => {
    const onMessage = (message: T & { readonly kind?: string }) => {
      if (message.kind !== kind) return
      cleanup()
      resolve(message)
    }
    const cleanup = () => {
      worker.off('message', onMessage)
      worker.off('error', onError)
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    worker.on('message', onMessage)
    worker.on('error', onError)
  })
}

describe('Session Host cutover validation concurrency', () => {
  let temporaryRoot = ''
  const workers: Worker[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-cutover-concurrency-'))
  })

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.terminate()))
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('validates one canonical read snapshot while another process commits Sessions', async () => {
    const sourceDatabasePath = path.join(temporaryRoot, 'openwaggle.db')
    const targetDatabasePath = path.join(temporaryRoot, 'session-host', 'session-host.sqlite')
    const recoveryDatabasePath = path.join(temporaryRoot, 'openwaggle.pre-session-host-v2.db')
    const paths = { sourceDatabasePath, targetDatabasePath, recoveryDatabasePath }
    seedLegacyDatabase(sourceDatabasePath)
    await runSessionHostCutover(paths, 1_000, fakeEmbeddingModel)

    const journal = openHostSqliteDatabase(targetDatabasePath)
    try {
      journal.exec('PRAGMA journal_mode = WAL')
    } finally {
      journal.close()
    }

    // The writer runs in this process, so it must use the cutover's SQLite library: a second
    // SQLite copy closing its descriptor would drop the cutover connection's locks (#371).
    const writerData: ConcurrentSessionWriterData = {
      databasePath: targetDatabasePath,
      betterSqlitePath: createRequire(import.meta.url).resolve('better-sqlite3'),
    }
    const worker = new Worker(SESSION_HOST_SCRIPT.concurrentSessionWriter, {
      workerData: writerData,
    })
    workers.push(worker)
    await waitForWorkerMessage(worker, 'ready')
    const finished = waitForWorkerMessage<{ readonly kind: 'done'; readonly inserted: number }>(
      worker,
      'done',
    )

    for (let index = 0; index < 30; index += 1) {
      await expect(
        runSessionHostCutover(paths, 2_000 + index, fakeEmbeddingModel),
      ).resolves.toEqual({
        status: 'already-complete',
        targetDatabasePath,
      })
    }

    expect((await finished).inserted).toBeGreaterThan(0)
  }, 30_000)
})

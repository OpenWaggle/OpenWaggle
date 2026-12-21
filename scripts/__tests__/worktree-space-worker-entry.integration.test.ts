import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import {
  WORKTREE_SPACE_CANCEL_FLAG_BYTES,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  worktreeSpaceWorkerReply,
  type WorktreeSpaceMeasureRequest,
  type WorktreeSpaceWorkerReply,
} from '../../src/main/adapters/worktree-space-worker-job'
import { buildMainWorkerEntry, WORKTREE_SPACE_WORKER_ENTRY } from '../vite/main-worker-entries'

const FILE_BYTES = 32 * 1024
const REPLY_TIMEOUT_MS = 15_000

let outDir = ''
let entryPath = ''
let temporaryRoot = ''

beforeAll(async () => {
  await fs.mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await fs.mkdtemp(path.resolve('.tmp', 'worktree-space-entry-'))
  await buildMainWorkerEntry(WORKTREE_SPACE_WORKER_ENTRY, outDir)
  entryPath = path.join(outDir, WORKTREE_SPACE_WORKER_ENTRY.fileName)
}, 120_000)

afterAll(async () => {
  await fs.rm(outDir, { recursive: true, force: true })
})

afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
})

function sendRequest(worker: Worker, request: WorktreeSpaceMeasureRequest) {
  return new Promise<WorktreeSpaceWorkerReply>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Worker timed out.')), REPLY_TIMEOUT_MS)
    const onMessage = (message: unknown) => {
      const reply = worktreeSpaceWorkerReply(message)
      if (reply === undefined || reply.id !== request.id) return
      clearTimeout(timer)
      worker.off('message', onMessage)
      resolve(reply)
    }
    worker.on('message', onMessage)
    worker.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    worker.postMessage(request)
  })
}

it('measures reclaimable bytes, skips hard links, honors cancel flag, and exits cleanly', async () => {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-worktree-space-worker-'))
  const worktree = path.join(temporaryRoot, 'wt')
  const store = path.join(temporaryRoot, 'store')
  await fs.mkdir(path.join(worktree, 'nested'), { recursive: true })
  await fs.mkdir(store)
  await fs.writeFile(path.join(worktree, 'nested', 'own.bin'), Buffer.alloc(FILE_BYTES, 1))
  await fs.writeFile(path.join(store, 'shared.bin'), Buffer.alloc(FILE_BYTES * 4, 2))
  await fs.link(path.join(store, 'shared.bin'), path.join(worktree, 'shared.bin'))

  const worker = new Worker(entryPath)
  try {
    const measured = await sendRequest(worker, {
      id: 1,
      root: worktree,
      cancelFlag: new SharedArrayBuffer(WORKTREE_SPACE_CANCEL_FLAG_BYTES),
    })
    expect(measured.ok).toBe(true)
    if (measured.ok) {
      expect(measured.bytes).toBeGreaterThanOrEqual(FILE_BYTES)
      expect(measured.bytes).toBeLessThan(FILE_BYTES * 4)
    }

    const cancelFlag = new SharedArrayBuffer(WORKTREE_SPACE_CANCEL_FLAG_BYTES)
    Atomics.store(new Int32Array(cancelFlag), 0, 1)
    const cancelled = await sendRequest(worker, { id: 2, root: worktree, cancelFlag })
    expect(cancelled).toEqual({ id: 2, ok: false, cancelled: true })

    const exited = new Promise<number>((resolve) => worker.once('exit', resolve))
    worker.postMessage(WORKTREE_SPACE_CLOSE_MESSAGE)
    await expect(exited).resolves.toBe(0)
  } finally {
    await worker.terminate()
  }
})

/**
 * Dedicated worker thread for measuring worktree Reclaimable space (ADR 0060).
 *
 * Walking `node_modules` and build directories with async `lstat` on the Session Host thread
 * saturates Node's 4-thread libuv threadpool and allocates Effect fibers per entry. Running
 * synchronous `readdirSync` and `lstatSync` here keeps zero load on the Host event loop and
 * libuv pool, and checks a SharedArrayBuffer cancel flag every `CANCEL_CHECK_INTERVAL` entries
 * so Host drain, worktree removal, or foreground preemption cancels a walk in milliseconds.
 */
import { lstatSync, readdirSync, type BigIntStats } from 'node:fs'
import path from 'node:path'
import { parentPort } from 'node:worker_threads'
import {
  isWorktreeSpaceMeasureRequest,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  type WorktreeSpaceWorkerReply,
} from '../worktree-space-worker-job'

/** POSIX `st_blocks` counts 512-byte units whatever the file system's block size. */
const STAT_BLOCK_BYTES = 512
/** Check the shared cancellation flag every N visited entries. */
const CANCEL_CHECK_INTERVAL = 256

function allocatedBytes(info: BigIntStats) {
  // Windows reports no blocks; the file size is the best estimate there.
  return info.blocks > 0n ? Number(info.blocks) * STAT_BLOCK_BYTES : Number(info.size)
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : String(error)
}

function measureReclaimableBytesSync(root: string, cancelView: Int32Array) {
  const rootInfo = lstatSync(root, { bigint: true })
  if (!rootInfo.isDirectory()) return { cancelled: false, bytes: 0 } as const
  const device = rootInfo.dev
  let bytes = allocatedBytes(rootInfo)
  let visited = 0
  const pending = [root]
  while (pending.length > 0) {
    if (Atomics.load(cancelView, 0) !== 0) return { cancelled: true, bytes: 0 } as const
    const directory = pending.pop()
    if (directory === undefined) break
    let names: string[]
    try {
      names = readdirSync(directory)
    } catch {
      continue
    }
    for (const name of names) {
      visited += 1
      if (visited % CANCEL_CHECK_INTERVAL === 0 && Atomics.load(cancelView, 0) !== 0) {
        return { cancelled: true, bytes: 0 } as const
      }
      const entryPath = path.join(directory, name)
      let info: BigIntStats
      try {
        info = lstatSync(entryPath, { bigint: true })
      } catch {
        continue
      }
      // Another file system mounted inside is not freed by removing this folder.
      if (info.dev !== device) continue
      if (info.isDirectory()) {
        bytes += allocatedBytes(info)
        pending.push(entryPath)
        continue
      }
      // A file hard-linked from elsewhere (a package store) keeps its blocks after removal.
      if (info.nlink <= 1n) bytes += allocatedBytes(info)
    }
  }
  return { cancelled: false, bytes } as const
}

function startWorktreeSpaceWorker() {
  const port = parentPort
  if (port === null) throw new Error('The worktree space worker runs only as a worker thread.')
  const reply = (message: WorktreeSpaceWorkerReply) => port.postMessage(message)
  port.on('message', (message: unknown) => {
    if (message === WORKTREE_SPACE_CLOSE_MESSAGE) {
      port.close()
      return
    }
    if (!isWorktreeSpaceMeasureRequest(message)) return
    const cancelView = new Int32Array(message.cancelFlag)
    try {
      const result = measureReclaimableBytesSync(message.root, cancelView)
      if (result.cancelled) {
        reply({ id: message.id, ok: false, cancelled: true })
      } else {
        reply({ id: message.id, ok: true, bytes: result.bytes })
      }
    } catch (error) {
      reply({ id: message.id, ok: false, cancelled: false, error: errorMessage(error) })
    }
  })
}

startWorktreeSpaceWorker()

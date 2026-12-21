import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import {
  createWorktreeSpaceWorkerClient,
  WorktreeSpaceWalkCancelledError,
  type WorktreeSpaceWorkerPort,
} from '../filesystem-worktree-space-worker-client'
import {
  isWorktreeSpaceMeasureRequest,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  type WorktreeSpaceMeasureRequest,
} from '../worktree-space-worker-job'

class FakeWorker extends EventEmitter implements WorktreeSpaceWorkerPort {
  readonly posted: (WorktreeSpaceMeasureRequest | typeof WORKTREE_SPACE_CLOSE_MESSAGE)[] = []
  terminated = 0
  unreffed = 0

  emitMessage(message: unknown) {
    this.emit('message', message)
  }

  emitError(error: Error) {
    this.emit('error', error)
  }

  emitExit(code: number) {
    this.emit('exit', code)
  }

  postMessage(message: WorktreeSpaceMeasureRequest | typeof WORKTREE_SPACE_CLOSE_MESSAGE) {
    this.posted.push(message)
  }

  async terminate() {
    this.terminated += 1
    return 0
  }

  unref() {
    this.unreffed += 1
  }

  requestAt(index: number) {
    const item = this.posted[index]
    if (!isWorktreeSpaceMeasureRequest(item)) {
      throw new Error(`Expected measure request at index ${String(index)}.`)
    }
    return item
  }
}

describe('WorktreeSpaceWorkerClient', () => {
  it('wires cancelFlag on abort, unrefs worker, and closes cleanly when idle', async () => {
    const worker = new FakeWorker()
    const client = createWorktreeSpaceWorkerClient({
      createWorker: () => worker,
      fallbackMeasure: async () => 99,
      idleTimeoutMs: 25,
    })

    const first = client.measure('/wt/a')
    expect(worker.unreffed).toBe(1)
    const req = worker.requestAt(0)
    worker.emitMessage({ id: req.id, ok: true, bytes: 123 })
    await expect(first).resolves.toBe(123)

    // Cancel flips the SharedArrayBuffer flag to 1.
    const abort = new AbortController()
    const cancelled = client.measure('/wt/b', abort.signal)
    const req2 = worker.requestAt(1)
    abort.abort()
    expect(Atomics.load(new Int32Array(req2.cancelFlag), 0)).toBe(1)
    worker.emitMessage({ id: req2.id, ok: false, cancelled: true })
    await expect(cancelled).rejects.toBeInstanceOf(WorktreeSpaceWalkCancelledError)

    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(worker.posted).toContain(WORKTREE_SPACE_CLOSE_MESSAGE)
  })

  it('ignores stale exit and error events from a previously closed worker', async () => {
    const workers: FakeWorker[] = []
    const client = createWorktreeSpaceWorkerClient({
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      },
      fallbackMeasure: async () => 999,
      idleTimeoutMs: 60_000,
    })

    const p1 = client.measure('/wt/a')
    const firstWorker = workers[0]
    if (!firstWorker) throw new Error('Missing first worker')
    firstWorker.emitMessage({ id: firstWorker.requestAt(0).id, ok: true, bytes: 10 })
    await expect(p1).resolves.toBe(10)

    client.slim()
    const p2 = client.measure('/wt/b')
    const secondWorker = workers[1]
    if (!secondWorker) throw new Error('Missing second worker')

    // Late exit and error from the closed first worker must not touch the second worker.
    firstWorker.emitExit(0)
    firstWorker.emitError(new Error('late error'))
    expect(secondWorker.terminated).toBe(0)

    secondWorker.emitMessage({ id: secondWorker.requestAt(0).id, ok: true, bytes: 20 })
    await expect(p2).resolves.toBe(20)
  })

  it('falls back when worker creation fails or errors mid-job, and rejects on unexpected exit', async () => {
    const fallback = vi.fn(async () => 42)
    const brokenClient = createWorktreeSpaceWorkerClient({
      createWorker: () => {
        throw new Error('missing bundle')
      },
      fallbackMeasure: fallback,
    })
    await expect(brokenClient.measure('/wt/a')).resolves.toBe(42)
    expect(fallback).toHaveBeenCalledTimes(1)

    const errorWorker = new FakeWorker()
    const errorFallback = vi.fn(async () => 77)
    const errorClient = createWorktreeSpaceWorkerClient({
      createWorker: () => errorWorker,
      fallbackMeasure: errorFallback,
    })
    const errPromise = errorClient.measure('/wt/b')
    errorWorker.emitError(new Error('worker crashed'))
    await expect(errPromise).resolves.toBe(77)
    expect(errorFallback).toHaveBeenCalledTimes(1)

    const exitWorker = new FakeWorker()
    const exitClient = createWorktreeSpaceWorkerClient({
      createWorker: () => exitWorker,
      fallbackMeasure: async () => 88,
    })
    const exitPromise = exitClient.measure('/wt/c')
    exitWorker.emitExit(1)
    await expect(exitPromise).rejects.toThrow(/exited with code 1/)
  })
})

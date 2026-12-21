import { processEntryPaths } from './process-entries/process-entry-paths'
import { startWorkerThread } from './process-entries/worker-thread-launcher'
import {
  WORKTREE_SPACE_CANCEL_FLAG_BYTES,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  worktreeSpaceWorkerReply,
  type WorktreeSpaceMeasureRequest,
} from './worktree-space-worker-job'

const WORKER_IDLE_TIMEOUT_MS = 15_000

export class WorktreeSpaceWalkCancelledError extends Error {
  constructor() {
    super('Worktree space measurement was cancelled.')
    this.name = 'WorktreeSpaceWalkCancelledError'
  }
}

export interface WorktreeSpaceWorkerPort {
  on(event: 'message', listener: (message: unknown) => void): this
  on(event: 'error', listener: (error: Error) => void): this
  on(event: 'exit', listener: (code: number) => void): this
  postMessage(message: WorktreeSpaceMeasureRequest | typeof WORKTREE_SPACE_CLOSE_MESSAGE): void
  terminate(): Promise<number>
  unref?(): void
}

export type WorktreeSpaceWorkerFactory = () => WorktreeSpaceWorkerPort

const defaultWorkerFactory: WorktreeSpaceWorkerFactory = () =>
  startWorkerThread(processEntryPaths.worktreeSpaceWorker(), { workerData: undefined })

interface ActiveWorkerJob {
  readonly id: number
  readonly cancelView: Int32Array
  readonly resolve: (bytes: number) => void
  readonly reject: (error: Error) => void
}

class WorktreeSpaceWorkerClient {
  private readonly createWorker: WorktreeSpaceWorkerFactory
  private readonly fallbackMeasure: (root: string) => Promise<number>
  private readonly idleTimeoutMs: number
  private worker: WorktreeSpaceWorkerPort | null = null
  private workerUnavailable = false
  private activeJob: ActiveWorkerJob | null = null
  private nextId = 1
  private idleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(options: {
    readonly createWorker?: WorktreeSpaceWorkerFactory
    readonly fallbackMeasure: (root: string) => Promise<number>
    readonly idleTimeoutMs?: number
  }) {
    this.createWorker = options.createWorker ?? defaultWorkerFactory
    this.fallbackMeasure = options.fallbackMeasure
    this.idleTimeoutMs = options.idleTimeoutMs ?? WORKER_IDLE_TIMEOUT_MS
  }

  private clearIdleTimer() {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer)
      this.idleTimer = undefined
    }
  }

  private closeWorker() {
    this.clearIdleTimer()
    const current = this.worker
    if (current === null) return
    this.worker = null
    try {
      current.postMessage(WORKTREE_SPACE_CLOSE_MESSAGE)
    } catch {
      void current.terminate()
    }
  }

  private scheduleIdleClose() {
    this.clearIdleTimer()
    if (this.worker === null || this.activeJob !== null) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined
      if (this.activeJob === null) this.closeWorker()
    }, this.idleTimeoutMs)
    this.idleTimer.unref()
  }

  private failActive(error: Error, markUnavailable: boolean) {
    const job = this.activeJob
    this.activeJob = null
    const current = this.worker
    this.worker = null
    this.clearIdleTimer()
    if (markUnavailable) this.workerUnavailable = true
    if (current !== null) void current.terminate()
    job?.reject(error)
  }

  private ensureWorker() {
    if (this.workerUnavailable) return null
    if (this.worker !== null) return this.worker
    let started: WorktreeSpaceWorkerPort
    try {
      started = this.createWorker()
    } catch {
      this.workerUnavailable = true
      return null
    }
    started.unref?.()
    started.on('message', (message: unknown) => {
      if (this.worker === started) this.handleMessage(message)
    })
    started.on('error', (error) => {
      if (this.worker === started) this.failActive(error, this.activeJob !== null)
    })
    started.on('exit', (code) => {
      if (this.worker !== started) return
      this.worker = null
      if (this.activeJob !== null) {
        this.failActive(new Error(`Worktree space worker exited with code ${String(code)}.`), false)
      }
    })
    this.worker = started
    return started
  }

  private handleMessage(message: unknown) {
    const reply = worktreeSpaceWorkerReply(message)
    const job = this.activeJob
    if (reply === undefined || job === null || reply.id !== job.id) return
    this.activeJob = null
    this.scheduleIdleClose()
    if (reply.ok) {
      job.resolve(reply.bytes)
    } else {
      job.reject(reply.cancelled ? new WorktreeSpaceWalkCancelledError() : new Error(reply.error))
    }
  }

  async measure(root: string, signal?: AbortSignal) {
    if (signal?.aborted) throw new WorktreeSpaceWalkCancelledError()
    const started = this.ensureWorker()
    if (started === null) return this.measureFallback(root, signal)
    this.clearIdleTimer()
    const cancelFlag = new SharedArrayBuffer(WORKTREE_SPACE_CANCEL_FLAG_BYTES)
    const cancelView = new Int32Array(cancelFlag)
    const id = this.nextId++
    const onAbort = () => Atomics.store(cancelView, 0, 1)
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      return await new Promise<number>((resolve, reject) => {
        this.activeJob = { id, cancelView, resolve, reject }
        if (signal?.aborted) Atomics.store(cancelView, 0, 1)
        started.postMessage({ id, root, cancelFlag })
      })
    } catch (error) {
      if (this.workerUnavailable && !(error instanceof WorktreeSpaceWalkCancelledError)) {
        return await this.measureFallback(root, signal)
      }
      throw error
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  private async measureFallback(root: string, signal?: AbortSignal) {
    const bytes = await this.fallbackMeasure(root)
    if (signal?.aborted) throw new WorktreeSpaceWalkCancelledError()
    return bytes
  }

  slim() {
    if (this.activeJob === null) this.closeWorker()
  }
}

export function createWorktreeSpaceWorkerClient(options: {
  readonly createWorker?: WorktreeSpaceWorkerFactory
  readonly fallbackMeasure: (root: string) => Promise<number>
  readonly idleTimeoutMs?: number
}) {
  return new WorktreeSpaceWorkerClient(options)
}

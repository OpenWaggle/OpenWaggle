import { Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { createLogger } from '../logger'
import { isNotFound, withFileSystem } from '../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import type { WorktreeSpaceMeasurement } from '../ports/worktree-space-service'
import { processEntryPaths } from './process-entries/process-entry-paths'
import { startWorkerThread } from './process-entries/worker-thread-launcher'
import {
  WORKTREE_SPACE_CANCEL_FLAG_BYTES,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  worktreeSpaceWorkerReply,
  type WorktreeSpaceMeasureRequest,
} from './worktree-space-worker-job'

const logger = createLogger('worktree-space-cache')
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const SPACE_CACHE_MAX_ENTRIES = 1_000
const WORKER_IDLE_TIMEOUT_MS = 15_000
const STAT_BLOCK_BYTES = 512
const LSTAT_CONCURRENCY = 32
const EMPTY_NAMES: readonly string[] = []

const storedCacheSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      reclaimableBytes: Schema.Number,
      measuredAt: Schema.Number,
    }),
  ),
})

export class WorktreeSpaceWalkCancelledError extends Error {
  constructor() {
    super('Worktree space measurement was cancelled.')
    this.name = 'WorktreeSpaceWalkCancelledError'
  }
}

function allocatedBytes(info: FileSystem.File.Info) {
  const blocks = Option.getOrUndefined(info.blocks)
  return blocks !== undefined && blocks > 0n ? Number(blocks) * STAT_BLOCK_BYTES : Number(info.size)
}

/** Reclaimable space of one folder: blocks of everything in it that is not linked from elsewhere. */
export function measureReclaimableBytes(root: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const rootInfo = yield* fs.lstat(root)
      if (rootInfo.type !== 'Directory') return 0
      const state = { bytes: allocatedBytes(rootInfo), device: rootInfo.dev }
      const pending = [root]
      while (pending.length > 0) {
        const directory = pending.pop()
        if (directory === undefined) break
        const names = yield* fs
          .readDirectory(directory)
          .pipe(Effect.catch(() => Effect.succeed(EMPTY_NAMES)))
        const folders = yield* Effect.forEach(
          names,
          (name) => {
            const entryPath = path.join(directory, name)
            return fs.lstat(entryPath).pipe(
              Effect.map((info) => {
                if (info.dev !== state.device) return null
                if (info.type === 'Directory') {
                  state.bytes += allocatedBytes(info)
                  return entryPath
                }
                if (Option.getOrElse(info.nlink, () => 1n) <= 1n) {
                  state.bytes += allocatedBytes(info)
                }
                return null
              }),
              Effect.catch(() => Effect.succeed(null)),
            )
          },
          { concurrency: LSTAT_CONCURRENCY },
        )
        for (const folder of folders) if (folder !== null) pending.push(folder)
      }
      return state.bytes
    }),
  )
}

export async function readPersistedWorktreeSpaceCache(file: string) {
  const empty = new Map<string, WorktreeSpaceMeasurement>()
  let parsed: unknown
  try {
    parsed = JSON.parse(await withFileSystem((fs) => fs.readFileString(file, 'utf8')))
  } catch (error) {
    if (!isNotFound(error)) {
      logger.warn('Ignoring an unreadable worktree space cache', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return empty
  }
  const decoded = safeDecodeUnknown(storedCacheSchema, parsed)
  if (!decoded.success) {
    logger.warn('Ignoring an invalid worktree space cache', { issues: decoded.issues })
    return empty
  }
  for (const entry of decoded.data.entries) {
    if (
      Number.isFinite(entry.reclaimableBytes) &&
      entry.reclaimableBytes >= 0 &&
      Number.isFinite(entry.measuredAt)
    ) {
      empty.set(platformPath().resolve(entry.path), {
        reclaimableBytes: entry.reclaimableBytes,
        measuredAt: entry.measuredAt,
      })
    }
  }
  return empty
}

export async function writePersistedWorktreeSpaceCache(
  file: string,
  cache: ReadonlyMap<string, WorktreeSpaceMeasurement>,
) {
  const entries = [...cache.entries()]
    .sort((left, right) => right[1].measuredAt - left[1].measuredAt)
    .slice(0, SPACE_CACHE_MAX_ENTRIES)
    .map(([worktreePath, measurement]) => ({
      path: worktreePath,
      reclaimableBytes: measurement.reclaimableBytes,
      measuredAt: measurement.measuredAt,
    }))
  const payload = { version: 1, entries } satisfies typeof storedCacheSchema.Type
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(file), { recursive: true, mode: DIRECTORY_MODE }),
  )
  const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
  try {
    await withFileSystem((fs) =>
      fs.writeFileString(temporary, `${JSON.stringify(payload)}\n`, { mode: FILE_MODE }),
    )
    await withFileSystem((fs) => fs.rename(temporary, file))
  } catch (error) {
    await withFileSystem((fs) => fs.remove(temporary, { force: true })).catch(() => undefined)
    throw error
  }
}

export interface WorktreeSpaceWorkerPort {
  on(event: 'message', listener: (message: unknown) => void): this
  on(event: 'error', listener: (error: Error) => void): this
  on(event: 'exit', listener: (code: number) => void): this
  postMessage(message: WorktreeSpaceMeasureRequest | typeof WORKTREE_SPACE_CLOSE_MESSAGE): void
  terminate(): Promise<number>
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
    started.on('message', (message: unknown) => this.handleMessage(message))
    started.on('error', (error) => this.failActive(error, this.activeJob !== null))
    started.on('exit', (code) => {
      if (this.worker === started) this.worker = null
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
    const id = this.nextId
    this.nextId += 1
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

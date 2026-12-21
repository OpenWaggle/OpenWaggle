import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { appPaths } from '../host-shell/app-paths'
import { createLogger } from '../logger'
import { platformPath } from '../platform/platform-services'
import {
  WORKTREE_SPACE_ARCHIVED_CACHE_MS,
  WORKTREE_SPACE_CACHE_MS,
  type WorktreeSpaceMeasurement,
  type WorktreeSpaceMeasureOptions,
  WorktreeSpaceService,
} from '../ports/worktree-space-service'
import {
  attachWalkWaiter,
  measureReclaimableBytes,
  type QueuedWalk,
  readPersistedWorktreeSpaceCache,
  settleWalk,
  writePersistedWorktreeSpaceCache,
} from './filesystem-worktree-space-cache'
import {
  createWorktreeSpaceWorkerClient,
  WorktreeSpaceWalkCancelledError,
  type WorktreeSpaceWorkerFactory,
} from './filesystem-worktree-space-worker-client'

export { measureReclaimableBytes, WORKTREE_SPACE_ARCHIVED_CACHE_MS, WORKTREE_SPACE_CACHE_MS }

const logger = createLogger('worktree-space')
const CACHE_DIRECTORY = 'worktree-removal'
const CACHE_FILE = 'space-cache.json'
const CACHE_FLUSH_DEBOUNCE_MS = 2_000

interface ActiveWalk {
  readonly item: QueuedWalk
  readonly abort: AbortController
  preempted: boolean
}

export interface WorktreeSpaceServiceOptions {
  readonly now?: () => number
  readonly measure?: (root: string, signal?: AbortSignal) => Promise<number>
  readonly createWorker?: WorktreeSpaceWorkerFactory
  readonly resolveCacheFile?: () => string
  readonly flushDebounceMs?: number
}

class WorktreeSpaceStore {
  private readonly now: () => number
  private readonly workerClient: ReturnType<typeof createWorktreeSpaceWorkerClient> | null
  private readonly measureFolder: (root: string, signal?: AbortSignal) => Promise<number>
  private readonly resolveCacheFile: (() => string) | undefined
  private readonly flushDebounceMs: number
  private readonly cache = new Map<string, WorktreeSpaceMeasurement>()
  private readonly dirty = new Map<string, number>()
  private readonly inFlight = new Map<string, QueuedWalk>()
  private readonly queue: QueuedWalk[] = []
  private readonly generations = new Map<string, number>()
  private dirtySeq = 0
  private loaded: boolean
  private loadPromise: Promise<void> | null = null
  private activeWalk: ActiveWalk | null = null
  private persistDirty = false
  private persistTimer: ReturnType<typeof setTimeout> | undefined
  private persistChain: Promise<void> = Promise.resolve()

  constructor(options: WorktreeSpaceServiceOptions) {
    this.now = options.now ?? Date.now
    this.workerClient = options.measure
      ? null
      : createWorktreeSpaceWorkerClient({
          ...(options.createWorker ? { createWorker: options.createWorker } : {}),
          fallbackMeasure: measureReclaimableBytes,
        })
    this.measureFolder =
      options.measure ??
      ((root, signal) => this.workerClient?.measure(root, signal) ?? Promise.resolve(0))
    this.resolveCacheFile = options.resolveCacheFile
    this.flushDebounceMs = options.flushDebounceMs ?? CACHE_FLUSH_DEBOUNCE_MS
    this.loaded = this.resolveCacheFile === undefined
  }

  private async ensureLoaded() {
    if (this.loaded || !this.resolveCacheFile) return
    this.loadPromise ??= readPersistedWorktreeSpaceCache(this.resolveCacheFile())
      .then((stored) => {
        for (const [p, m] of stored) {
          if (!this.cache.has(p) && (this.generations.get(p) ?? 0) === 0) this.cache.set(p, m)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.loaded = true
      })
    await this.loadPromise
  }

  private flushPersist() {
    clearTimeout(this.persistTimer)
    this.persistTimer = undefined
    if (!this.persistDirty || !this.resolveCacheFile) return this.persistChain
    this.persistDirty = false
    const file = this.resolveCacheFile()
    const snapshot = new Map(this.cache)
    this.persistChain = this.persistChain
      .catch(() => undefined)
      .then(() => writePersistedWorktreeSpaceCache(file, snapshot))
      .catch((error: unknown) =>
        logger.warn('Could not persist worktree space cache', {
          error: error instanceof Error ? error.message : String(error),
        }),
      )
    return this.persistChain
  }

  private schedulePersist() {
    if (!this.resolveCacheFile) return
    this.persistDirty = true
    if (this.persistTimer !== undefined) return
    this.persistTimer = setTimeout(() => void this.flushPersist(), this.flushDebounceMs)
    this.persistTimer.unref()
  }

  private insertBeforeBackground(item: QueuedWalk) {
    const idx = this.queue.findIndex((queued) => queued.priority === 'background')
    this.queue.splice(idx < 0 ? this.queue.length : idx, 0, item)
  }

  private dropQueued(item: QueuedWalk) {
    const idx = this.queue.indexOf(item)
    return idx >= 0 && this.queue.splice(idx, 1).length > 0
  }

  private clearInFlight(item: QueuedWalk) {
    if (this.inFlight.get(item.worktreePath) === item) this.inFlight.delete(item.worktreePath)
  }

  private attach(item: QueuedWalk, signal?: AbortSignal) {
    return attachWalkWaiter(
      item,
      () => {
        this.clearInFlight(item)
        this.dropQueued(item)
        if (this.activeWalk?.item === item) this.activeWalk.abort.abort()
      },
      signal,
    )
  }

  private pump() {
    if (this.activeWalk !== null) return
    const item = this.queue.shift() ?? null
    if (item === null) return
    const dirtyToken = this.dirty.get(item.worktreePath)
    const current: ActiveWalk = { item, abort: new AbortController(), preempted: false }
    this.activeWalk = current
    void this.measureFolder(item.worktreePath, current.abort.signal)
      .then(
        (reclaimableBytes) => {
          const measurement = { reclaimableBytes, measuredAt: this.now() }
          if ((this.generations.get(item.worktreePath) ?? 0) === item.generation) {
            this.cache.set(item.worktreePath, measurement)
            if (dirtyToken !== undefined && this.dirty.get(item.worktreePath) === dirtyToken) {
              this.dirty.delete(item.worktreePath)
            }
            this.schedulePersist()
          }
          this.clearInFlight(item)
          settleWalk(item, measurement)
        },
        (error: unknown) => {
          if (
            current.preempted &&
            item.waiters.size > 0 &&
            error instanceof WorktreeSpaceWalkCancelledError
          ) {
            this.insertBeforeBackground(item)
            return
          }
          this.clearInFlight(item)
          settleWalk(item, undefined, error)
        },
      )
      .finally(() => {
        if (this.activeWalk === current) this.activeWalk = null
        this.pump()
      })
  }

  private joinOrEnqueue(
    worktreePath: string,
    opts: { priority: 'foreground' | 'background'; force: boolean; generation: number },
    signal?: AbortSignal,
  ) {
    const running = this.inFlight.get(worktreePath)
    if (running !== undefined && !(opts.force && this.activeWalk?.item === running)) {
      if (
        opts.priority === 'foreground' &&
        running.priority === 'background' &&
        this.dropQueued(running)
      ) {
        running.priority = 'foreground'
        this.insertBeforeBackground(running)
      }
      return this.attach(running, signal)
    }
    const item: QueuedWalk = {
      worktreePath,
      generation: opts.generation,
      priority: opts.priority,
      waiters: new Set(),
    }
    const promise = this.attach(item, signal)
    this.inFlight.set(worktreePath, item)
    if (opts.priority === 'foreground') {
      this.insertBeforeBackground(item)
      const bg = this.activeWalk
      if (bg?.item.priority === 'background' && bg.item.worktreePath !== worktreePath) {
        bg.preempted = true
        bg.abort.abort()
      }
    } else {
      this.queue.push(item)
    }
    this.pump()
    return promise
  }

  async cached(worktreePath: string, maxAgeMs: number) {
    await this.ensureLoaded()
    const known = this.cache.get(worktreePath)
    return known && this.now() - known.measuredAt < maxAgeMs ? known : null
  }

  async measure(
    worktreePath: string,
    opts: WorktreeSpaceMeasureOptions = {},
    signal?: AbortSignal,
  ) {
    if (signal?.aborted) throw new WorktreeSpaceWalkCancelledError()
    const generation = this.generations.get(worktreePath) ?? 0
    if (!this.loaded) await this.ensureLoaded()
    if (signal?.aborted) throw new WorktreeSpaceWalkCancelledError()
    const force = opts.force === true
    const known = !force && !this.dirty.has(worktreePath) ? this.cache.get(worktreePath) : null
    if (known && this.now() - known.measuredAt < (opts.maxAgeMs ?? WORKTREE_SPACE_CACHE_MS)) {
      return known
    }
    const priority = opts.priority ?? 'foreground'
    return this.joinOrEnqueue(worktreePath, { priority, force, generation }, signal)
  }

  markDirty(worktreePath: string) {
    this.dirty.set(worktreePath, ++this.dirtySeq)
  }

  isDirty(worktreePath: string) {
    return this.dirty.has(worktreePath)
  }

  async prune(keepPaths: ReadonlySet<string>) {
    await this.ensureLoaded()
    const keep = new Set([...keepPaths].map((entry) => platformPath().resolve(entry)))
    for (const p of [...this.dirty.keys()]) if (!keep.has(p)) this.dirty.delete(p)
    const stale = [...this.cache.keys()].filter((p) => !keep.has(p))
    for (const p of stale) this.cache.delete(p)
    if (stale.length > 0) {
      this.persistDirty = true
      await this.flushPersist()
    }
  }

  forget(worktreePath: string) {
    const removed = this.cache.delete(worktreePath)
    this.dirty.delete(worktreePath)
    const existing = this.inFlight.get(worktreePath)
    if (existing !== undefined) {
      this.inFlight.delete(worktreePath)
      if (this.dropQueued(existing)) {
        settleWalk(existing, undefined, new WorktreeSpaceWalkCancelledError())
      }
    }
    this.generations.set(worktreePath, (this.generations.get(worktreePath) ?? 0) + 1)
    if (this.activeWalk?.item.worktreePath === worktreePath) this.activeWalk.abort.abort()
    if (removed) this.schedulePersist()
  }

  async slim() {
    this.workerClient?.slim()
    await this.flushPersist()
  }
}

export function createWorktreeSpaceService(options: WorktreeSpaceServiceOptions = {}) {
  const store = new WorktreeSpaceStore(options)
  const resolve = (p: string) => platformPath().resolve(p)
  return WorktreeSpaceService.of({
    measure: (p, opts) =>
      Effect.tryPromise({
        try: (signal) => store.measure(resolve(p), opts, signal),
        catch: (cause) => new Error(`Could not measure ${p}.`, { cause }),
      }),
    cached: (p, maxAgeMs = WORKTREE_SPACE_CACHE_MS) =>
      Effect.promise(() => store.cached(resolve(p), maxAgeMs)),
    markDirty: (p) => Effect.sync(() => store.markDirty(resolve(p))),
    isDirty: (p) => Effect.sync(() => store.isDirty(resolve(p))),
    prune: (keepPaths) => Effect.promise(() => store.prune(keepPaths)),
    forget: (p) => Effect.sync(() => store.forget(resolve(p))),
    slim: () => Effect.promise(() => store.slim()),
  })
}

let liveSpaceService: ReturnType<typeof createWorktreeSpaceService> | null = null
export function getLiveWorktreeSpaceService() {
  return (liveSpaceService ??= createWorktreeSpaceService({
    resolveCacheFile: () => platformPath().join(appPaths.userData(), CACHE_DIRECTORY, CACHE_FILE),
  }))
}
export const WorktreeSpaceServiceLive = Layer.sync(WorktreeSpaceService, () =>
  getLiveWorktreeSpaceService(),
)

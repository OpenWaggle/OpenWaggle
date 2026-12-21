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
  createWorktreeSpaceWorkerClient,
  measureReclaimableBytes,
  readPersistedWorktreeSpaceCache,
  WorktreeSpaceWalkCancelledError,
  writePersistedWorktreeSpaceCache,
  type WorktreeSpaceWorkerFactory,
} from './filesystem-worktree-space-cache'

export { measureReclaimableBytes, WORKTREE_SPACE_ARCHIVED_CACHE_MS, WORKTREE_SPACE_CACHE_MS }

const logger = createLogger('worktree-space')
const CACHE_DIRECTORY = 'worktree-removal'
const CACHE_FILE = 'space-cache.json'
const CACHE_FLUSH_DEBOUNCE_MS = 2_000

interface QueuedWalk {
  readonly worktreePath: string
  readonly generation: number
  readonly priority: 'foreground' | 'background'
  readonly promise: Promise<WorktreeSpaceMeasurement>
  readonly resolve: (value: WorktreeSpaceMeasurement) => void
  readonly reject: (error: unknown) => void
}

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
  private readonly dirty = new Set<string>()
  private readonly inFlight = new Map<string, QueuedWalk>()
  private readonly foregroundQueue: QueuedWalk[] = []
  private readonly backgroundQueue: QueuedWalk[] = []
  private readonly generations = new Map<string, number>()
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
          ...(options.createWorker === undefined ? {} : { createWorker: options.createWorker }),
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
    if (this.loaded || this.resolveCacheFile === undefined) return
    this.loadPromise ??= readPersistedWorktreeSpaceCache(this.resolveCacheFile())
      .then((stored) => {
        for (const [worktreePath, measurement] of stored) {
          if (!this.cache.has(worktreePath) && (this.generations.get(worktreePath) ?? 0) === 0) {
            this.cache.set(worktreePath, measurement)
          }
        }
        this.loaded = true
      })
      .catch(() => {
        this.loaded = true
      })
    await this.loadPromise
  }

  private flushPersist() {
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer)
      this.persistTimer = undefined
    }
    if (!this.persistDirty || this.resolveCacheFile === undefined) return this.persistChain
    this.persistDirty = false
    const file = this.resolveCacheFile()
    const snapshot = new Map(this.cache)
    this.persistChain = this.persistChain
      .catch(() => undefined)
      .then(() => writePersistedWorktreeSpaceCache(file, snapshot))
      .catch((error: unknown) => {
        logger.warn('Could not persist worktree space cache', {
          error: error instanceof Error ? error.message : String(error),
        })
      })
    return this.persistChain
  }

  private schedulePersist() {
    if (this.resolveCacheFile === undefined) return
    this.persistDirty = true
    if (this.persistTimer !== undefined) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined
      void this.flushPersist()
    }, this.flushDebounceMs)
    this.persistTimer.unref()
  }

  private pump() {
    if (this.activeWalk !== null) return
    const item = this.foregroundQueue.shift() ?? this.backgroundQueue.shift() ?? null
    if (item === null) return
    const abort = new AbortController()
    const current: ActiveWalk = { item, abort, preempted: false }
    this.activeWalk = current
    void this.measureFolder(item.worktreePath, abort.signal)
      .then(
        (reclaimableBytes) => {
          const measurement = { reclaimableBytes, measuredAt: this.now() }
          if ((this.generations.get(item.worktreePath) ?? 0) === item.generation) {
            this.cache.set(item.worktreePath, measurement)
            this.dirty.delete(item.worktreePath)
            this.schedulePersist()
          }
          if (this.inFlight.get(item.worktreePath) === item) this.inFlight.delete(item.worktreePath)
          item.resolve(measurement)
        },
        (error: unknown) => {
          if (current.preempted && error instanceof WorktreeSpaceWalkCancelledError) {
            this.backgroundQueue.unshift(item)
            return
          }
          if (this.inFlight.get(item.worktreePath) === item) this.inFlight.delete(item.worktreePath)
          item.reject(error)
        },
      )
      .finally(() => {
        if (this.activeWalk === current) this.activeWalk = null
        this.pump()
      })
  }

  private reuseInFlight(
    worktreePath: string,
    priority: 'foreground' | 'background',
    force: boolean,
  ) {
    const running = this.inFlight.get(worktreePath)
    if (running === undefined || (force && this.activeWalk?.item === running)) return null
    if (priority === 'foreground') {
      const index = this.backgroundQueue.indexOf(running)
      if (index >= 0) {
        this.backgroundQueue.splice(index, 1)
        this.foregroundQueue.push(running)
      }
    }
    return running.promise
  }

  private enqueue(worktreePath: string, priority: 'foreground' | 'background', generation: number) {
    let resolve: (value: WorktreeSpaceMeasurement) => void = () => undefined
    let reject: (error: unknown) => void = () => undefined
    const promise = new Promise<WorktreeSpaceMeasurement>((res, rej) => {
      resolve = res
      reject = rej
    })
    const item: QueuedWalk = {
      worktreePath,
      generation,
      priority,
      promise,
      resolve,
      reject,
    }
    this.inFlight.set(worktreePath, item)
    if (priority === 'foreground') {
      this.foregroundQueue.push(item)
      if (
        this.activeWalk !== null &&
        this.activeWalk.item.priority === 'background' &&
        this.activeWalk.item.worktreePath !== worktreePath
      ) {
        this.activeWalk.preempted = true
        this.activeWalk.abort.abort()
      }
    } else {
      this.backgroundQueue.push(item)
    }
    this.pump()
    return promise
  }

  async cached(worktreePath: string, maxAgeMs: number) {
    await this.ensureLoaded()
    const known = this.cache.get(worktreePath)
    return known && this.now() - known.measuredAt < maxAgeMs ? known : null
  }

  async measure(worktreePath: string, measureOptions: WorktreeSpaceMeasureOptions = {}) {
    const generation = this.generations.get(worktreePath) ?? 0
    if (!this.loaded) await this.ensureLoaded()
    const maxAgeMs = measureOptions.maxAgeMs ?? WORKTREE_SPACE_CACHE_MS
    const priority = measureOptions.priority ?? 'foreground'
    const force = measureOptions.force === true
    if (!force && !this.dirty.has(worktreePath)) {
      const known = this.cache.get(worktreePath)
      if (known && this.now() - known.measuredAt < maxAgeMs) return known
    }
    return (
      this.reuseInFlight(worktreePath, priority, force) ??
      this.enqueue(worktreePath, priority, generation)
    )
  }

  markDirty(worktreePath: string) {
    this.dirty.add(worktreePath)
  }

  isDirty(worktreePath: string) {
    return this.dirty.has(worktreePath)
  }

  async prune(keepPaths: ReadonlySet<string>) {
    await this.ensureLoaded()
    const resolvedKeep = new Set([...keepPaths].map((entry) => platformPath().resolve(entry)))
    let changed = false
    for (const cachedPath of [...this.cache.keys()]) {
      if (resolvedKeep.has(cachedPath)) continue
      this.cache.delete(cachedPath)
      this.dirty.delete(cachedPath)
      changed = true
    }
    if (changed) {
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
      for (const queue of [this.foregroundQueue, this.backgroundQueue]) {
        const index = queue.indexOf(existing)
        if (index >= 0) {
          queue.splice(index, 1)
          existing.reject(new WorktreeSpaceWalkCancelledError())
        }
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
  return WorktreeSpaceService.of({
    measure: (worktreePath, measureOptions) =>
      Effect.tryPromise({
        try: () => store.measure(platformPath().resolve(worktreePath), measureOptions),
        catch: (cause) => new Error(`Could not measure ${worktreePath}.`, { cause }),
      }),
    cached: (worktreePath, maxAgeMs = WORKTREE_SPACE_CACHE_MS) =>
      Effect.promise(() => store.cached(platformPath().resolve(worktreePath), maxAgeMs)),
    markDirty: (worktreePath) =>
      Effect.sync(() => store.markDirty(platformPath().resolve(worktreePath))),
    isDirty: (worktreePath) =>
      Effect.sync(() => store.isDirty(platformPath().resolve(worktreePath))),
    prune: (keepPaths) => Effect.promise(() => store.prune(keepPaths)),
    forget: (worktreePath) => Effect.sync(() => store.forget(platformPath().resolve(worktreePath))),
    slim: () => Effect.promise(() => store.slim()),
  })
}

let liveSpaceService: ReturnType<typeof createWorktreeSpaceService> | null = null

export function getLiveWorktreeSpaceService() {
  liveSpaceService ??= createWorktreeSpaceService({
    resolveCacheFile: () => platformPath().join(appPaths.userData(), CACHE_DIRECTORY, CACHE_FILE),
  })
  return liveSpaceService
}

export const WorktreeSpaceServiceLive = Layer.sync(WorktreeSpaceService, () =>
  getLiveWorktreeSpaceService(),
)

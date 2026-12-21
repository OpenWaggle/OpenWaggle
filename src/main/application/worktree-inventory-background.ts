import type { WorktreeInventory, WorktreeInventoryOptions } from '@shared/types/worktree-inventory'
import * as Cause from 'effect/Cause'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { createLogger } from '../logger'
import { platformPath } from '../platform/platform-services'
import {
  WorktreeSpaceService,
  type WorktreeSpaceServiceShape,
} from '../ports/worktree-space-service'
import { subscribeGitStatusInvalidation } from '../services/git-status-cache'
import {
  publishSessionHostEvent,
  subscribeSessionHostEvents,
  tryGetSessionHostEventRuntime,
} from '../session-host/session-host-events'
import { awaitHostBackgroundTurn } from './host-background-turn'
import { listWorktreeInventory } from './worktree-inventory'
import {
  waitForWake,
  warmWorktreeSpaceEntries,
  withCachedWorktreeSpace,
} from './worktree-inventory-space-warm'

const logger = createLogger('worktree-inventory-warm')
export const WORKTREE_INVENTORY_WARM_START_DELAY = Duration.seconds(15)
export const WORKTREE_INVENTORY_FRESH_MS = 30_000
export const WORKTREE_INVENTORY_PERIODIC_MS = 600_000
export const WORKTREE_SPACE_SETTLE_MS = 30_000
const EVENT_THROTTLE_MS = 1_000

interface CacheState {
  readonly now: () => number
  readonly publish: (revision: number) => void
  readonly isDraining: () => boolean
  readonly settleUntil: Map<string, number>
  readonly wakeWaiters: Set<() => void>
  snapshot: { readonly inventory: WorktreeInventory; readonly computedAt: number } | null
  inventoryDirty: boolean
  inventoryRefreshing: boolean
  spaceRefreshing: boolean
  forceSpaceAll: boolean
  backgroundRunning: boolean
  activeScan: boolean
  revision: number
  lastPublishedAt: number
}

const isRefreshing = (state: CacheState) =>
  state.inventoryRefreshing ||
  state.spaceRefreshing ||
  (state.backgroundRunning && state.forceSpaceAll)

function emitChanged(state: CacheState, immediate = false) {
  const timestamp = state.now()
  if (!immediate && timestamp - state.lastPublishedAt < EVENT_THROTTLE_MS) return
  state.lastPublishedAt = timestamp
  state.revision += 1
  state.publish(state.revision)
}

function wakeState(state: CacheState) {
  for (const resolve of [...state.wakeWaiters]) {
    state.wakeWaiters.delete(resolve)
    resolve()
  }
}

function initialFlags() {
  return {
    snapshot: null,
    inventoryDirty: true,
    inventoryRefreshing: false,
    spaceRefreshing: false,
    forceSpaceAll: false,
    backgroundRunning: false,
    activeScan: false,
  } as const
}

function scanAndStore(state: CacheState, background: boolean) {
  return Effect.gen(function* () {
    if (state.activeScan) return state.snapshot?.inventory ?? null
    state.activeScan = true
    state.inventoryRefreshing = true
    const startedAt = state.now()
    try {
      const inventory = yield* listWorktreeInventory(startedAt, {
        background,
        isDraining: state.isDraining,
      })
      if (background && state.isDraining()) return null
      state.snapshot = { inventory, computedAt: startedAt }
      state.inventoryDirty = false
      const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
      if (space !== null) yield* space.prune(new Set(inventory.entries.map((entry) => entry.path)))
      return inventory
    } finally {
      state.activeScan = false
      state.inventoryRefreshing = false
    }
  })
}

function readForUi(state: CacheState, options: WorktreeInventoryOptions = {}) {
  return Effect.gen(function* () {
    const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
    if (options.refresh === true || state.snapshot === null) {
      const fresh = yield* listWorktreeInventory(state.now())
      state.snapshot = { inventory: fresh, computedAt: state.now() }
      state.inventoryDirty = false
      if (space !== null) {
        yield* space.prune(new Set(fresh.entries.map((entry) => entry.path)))
        if (options.refresh === true && fresh.entries.length > 0) {
          for (const entry of fresh.entries) {
            yield* space.markDirty(entry.path)
            state.settleUntil.delete(platformPath().resolve(entry.path))
          }
          state.forceSpaceAll = true
        }
      }
      wakeState(state)
      const hydrated = yield* withCachedWorktreeSpace(fresh, space)
      return { ...hydrated, cachedAt: state.snapshot.computedAt, refreshing: isRefreshing(state) }
    }
    const ageMs = state.now() - state.snapshot.computedAt
    if ((state.inventoryDirty || ageMs >= WORKTREE_INVENTORY_FRESH_MS) && !state.activeScan) {
      state.inventoryDirty = true
      if (state.backgroundRunning && !state.isDraining()) state.inventoryRefreshing = true
      wakeState(state)
    }
    const hydrated = yield* withCachedWorktreeSpace(state.snapshot.inventory, space)
    return { ...hydrated, cachedAt: state.snapshot.computedAt, refreshing: isRefreshing(state) }
  })
}

function runWarmPass(state: CacheState) {
  return Effect.gen(function* () {
    if (state.isDraining()) {
      state.inventoryRefreshing = false
      return WORKTREE_INVENTORY_PERIODIC_MS
    }
    yield* awaitHostBackgroundTurn
    if (state.isDraining()) {
      state.inventoryRefreshing = false
      return WORKTREE_INVENTORY_PERIODIC_MS
    }
    const ageMs = state.snapshot
      ? state.now() - state.snapshot.computedAt
      : Number.POSITIVE_INFINITY
    if (
      state.snapshot === null ||
      state.inventoryDirty ||
      ageMs >= WORKTREE_INVENTORY_PERIODIC_MS
    ) {
      const refreshed = yield* scanAndStore(state, true)
      if (refreshed !== null) emitChanged(state, true)
    } else {
      state.inventoryRefreshing = false
    }
    if (state.snapshot === null || state.isDraining()) return WORKTREE_INVENTORY_PERIODIC_MS
    const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
    if (space === null) return WORKTREE_INVENTORY_PERIODIC_MS
    const forceNow = state.forceSpaceAll
    state.forceSpaceAll = false
    return yield* warmWorktreeSpaceEntries(state.snapshot.inventory.entries, space, {
      now: state.now,
      isDraining: state.isDraining,
      periodicMs: WORKTREE_INVENTORY_PERIODIC_MS,
      settleUntil: state.settleUntil,
      forceNow,
      onProgress: () => emitChanged(state, false),
      onFinished: (measuredAny) => {
        if (measuredAny || forceNow) emitChanged(state, true)
      },
      setSpaceRefreshing: (refreshing) => {
        state.spaceRefreshing = refreshing
      },
    })
  })
}

export function createWorktreeInventoryCache(
  options: {
    readonly now?: () => number
    readonly publish?: (revision: number) => void
    readonly isDraining?: () => boolean
  } = {},
) {
  const state: CacheState = {
    now: options.now ?? Date.now,
    publish:
      options.publish ??
      ((revision) => publishSessionHostEvent({ kind: 'worktree-inventory-changed', revision })),
    isDraining:
      options.isDraining ?? (() => tryGetSessionHostEventRuntime()?.liveness.isDraining() ?? false),
    settleUntil: new Map(),
    wakeWaiters: new Set(),
    ...initialFlags(),
    revision: 0,
    lastPublishedAt: 0,
  }
  const markWorktreeMutated = (worktreePath: string, space?: WorktreeSpaceServiceShape) => {
    const resolved = platformPath().resolve(worktreePath)
    state.inventoryDirty = true
    state.settleUntil.set(resolved, state.now() + WORKTREE_SPACE_SETTLE_MS)
    if (space) void Effect.runPromise(space.markDirty(resolved))
    wakeState(state)
  }
  return {
    setBackgroundRunning: (running: boolean) => {
      state.backgroundRunning = running
    },
    waitForWake: (timeoutMs: number) => waitForWake(state.wakeWaiters, timeoutMs),
    markInventoryDirty: () => {
      state.inventoryDirty = true
      wakeState(state)
    },
    markWorktreeMutated,
    markSessionRunSettled: (sessionId: string, space?: WorktreeSpaceServiceShape) => {
      state.inventoryDirty = true
      for (const entry of state.snapshot?.inventory.entries ?? []) {
        if (entry.sessions.some((session) => session.sessionId === sessionId)) {
          markWorktreeMutated(entry.path, space)
        }
      }
      wakeState(state)
    },
    noteWorktreeRemoved: (worktreePath: string) => {
      const resolved = platformPath().resolve(worktreePath)
      state.inventoryDirty = true
      state.settleUntil.delete(resolved)
      if (state.snapshot !== null) {
        const entries = state.snapshot.inventory.entries.filter(
          (entry) => platformPath().resolve(entry.path) !== resolved,
        )
        if (entries.length !== state.snapshot.inventory.entries.length) {
          state.snapshot = {
            inventory: { ...state.snapshot.inventory, entries },
            computedAt: state.snapshot.computedAt,
          }
          emitChanged(state, true)
        }
      }
      wakeState(state)
    },
    noteSpaceMeasured: () => emitChanged(state, false),
    reset: () => {
      Object.assign(state, initialFlags())
      state.settleUntil.clear()
    },
    readForUi: (readOptions?: WorktreeInventoryOptions) => readForUi(state, readOptions),
    runWarmPass: () => runWarmPass(state),
  }
}

export const hostWorktreeInventoryCache = createWorktreeInventoryCache()

export const runWorktreeInventoryWarmBackground = Effect.forkScoped(
  Effect.gen(function* () {
    const space = Option.getOrUndefined(yield* Effect.serviceOption(WorktreeSpaceService))
    hostWorktreeInventoryCache.setBackgroundRunning(true)
    const unsubscribeGit = subscribeGitStatusInvalidation((workingPath) => {
      if (workingPath) hostWorktreeInventoryCache.markWorktreeMutated(workingPath, space)
      else hostWorktreeInventoryCache.markInventoryDirty()
    })
    const unsubscribeEvents = subscribeSessionHostEvents((payload) => {
      if (payload.kind === 'session-list-changed' && payload.catalogOnly !== true) {
        hostWorktreeInventoryCache.markInventoryDirty()
        return
      }
      if (payload.kind !== 'session-state-changed') return
      if (payload.operation === 'run-started') hostWorktreeInventoryCache.markInventoryDirty()
      if (payload.operation === 'run-settled') {
        hostWorktreeInventoryCache.markSessionRunSettled(payload.sessionId, space)
      }
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        hostWorktreeInventoryCache.setBackgroundRunning(false)
        unsubscribeGit()
        unsubscribeEvents()
      }),
    )
    yield* Effect.sleep(WORKTREE_INVENTORY_WARM_START_DELAY)
    while (true) {
      const waitMs = yield* hostWorktreeInventoryCache.runWarmPass().pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!Cause.hasInterruptsOnly(cause)) {
              logger.warn('Background worktree inventory warm pass failed', {
                cause: Cause.pretty(cause),
              })
            }
            return WORKTREE_INVENTORY_PERIODIC_MS
          }),
        ),
      )
      yield* hostWorktreeInventoryCache.waitForWake(waitMs)
    }
  }),
)

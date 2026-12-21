import type { WorktreeInventoryOptions } from '@shared/types/worktree-inventory'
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
  initialInventoryCacheFlags,
  type InventoryCacheState,
  isUiRecentlyActive,
  nextBackgroundScanWaitMs,
  pruneWorktreeCache,
  raiseWake,
  runForegroundScan,
  waitForWake,
  warmWorktreeSpaceEntries,
  withCachedWorktreeSpace,
  WORKTREE_INVENTORY_FRESH_MS,
  WORKTREE_INVENTORY_IDLE_COOLDOWN_MS,
  WORKTREE_INVENTORY_PERIODIC_MS,
} from './worktree-inventory-space-warm'

export { WORKTREE_INVENTORY_FRESH_MS, WORKTREE_INVENTORY_IDLE_COOLDOWN_MS }

const logger = createLogger('worktree-inventory-warm')
export const WORKTREE_INVENTORY_WARM_START_DELAY = Duration.seconds(15)
export const WORKTREE_SPACE_SETTLE_MS = 30_000
const EVENT_THROTTLE_MS = 1_000

function emitInventoryChanged(state: InventoryCacheState, immediate = false) {
  const timestamp = state.now()
  if (!immediate && timestamp - state.lastPublishedAt < EVENT_THROTTLE_MS) return
  state.lastPublishedAt = timestamp
  state.revision += 1
  state.publish(state.revision)
}

const isRefreshing = (state: InventoryCacheState) =>
  state.inventoryRefreshing ||
  state.spaceRefreshing ||
  (state.backgroundRunning && (state.forceSpaceAll || state.uiRequestedRefresh))

function markDirty(state: InventoryCacheState) {
  state.inventoryDirtySeq += 1
  state.inventoryDirty = true
}

function scanAndStore(state: InventoryCacheState, background: boolean) {
  return Effect.gen(function* () {
    if (state.activeScan) return state.snapshot?.inventory ?? null
    state.activeScan = true
    state.inventoryRefreshing = true
    const startedAt = state.now()
    const dirtySeq = state.inventoryDirtySeq
    try {
      const inventory = yield* listWorktreeInventory(startedAt, {
        background,
        isDraining: state.isDraining,
      })
      if (background && state.isDraining()) return null
      if (state.snapshot === null || startedAt >= state.snapshot.computedAt) {
        state.snapshot = { inventory, computedAt: startedAt }
        state.lastBackgroundScanAt = state.now()
        state.uiRequestedRefresh = false
        if (state.inventoryDirtySeq === dirtySeq) state.inventoryDirty = false
        const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
        yield* pruneWorktreeCache(state.settleUntil, inventory, space)
      }
      return inventory
    } finally {
      state.activeScan = false
      state.inventoryRefreshing = false
    }
  })
}

function maybeTriggerBackgroundRefresh(state: InventoryCacheState, computedAt: number) {
  const stale = state.now() - computedAt >= WORKTREE_INVENTORY_FRESH_MS
  const dueNow = stale || (state.inventoryDirty && nextBackgroundScanWaitMs(state) === 0)
  if (!dueNow || state.activeScan) return
  markDirty(state)
  if (stale) state.uiRequestedRefresh = true
  if (state.backgroundRunning && !state.isDraining()) state.inventoryRefreshing = true
  raiseWake(state.wake)
}

function readForUi(state: InventoryCacheState, options: WorktreeInventoryOptions = {}) {
  return Effect.gen(function* () {
    state.lastUiReadAt = state.now()
    const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
    if (options.refresh === true || state.snapshot === null) {
      const fresh = yield* runForegroundScan(state, space)
      if (options.refresh === true && space !== null && fresh.entries.length > 0) {
        for (const entry of fresh.entries) {
          yield* space.markDirty(entry.path)
          state.settleUntil.delete(platformPath().resolve(entry.path))
        }
        state.forceSpaceAll = true
      }
      raiseWake(state.wake)
      const hydrated = yield* withCachedWorktreeSpace(fresh, space)
      return {
        ...hydrated,
        cachedAt: state.snapshot?.computedAt ?? state.now(),
        refreshing: isRefreshing(state),
      }
    }
    maybeTriggerBackgroundRefresh(state, state.snapshot.computedAt)
    const hydrated = yield* withCachedWorktreeSpace(state.snapshot.inventory, space)
    return { ...hydrated, cachedAt: state.snapshot.computedAt, refreshing: isRefreshing(state) }
  })
}

function runWarmPass(state: InventoryCacheState) {
  return Effect.gen(function* () {
    state.wake.pending = false
    if (state.isDraining()) {
      state.inventoryRefreshing = false
      return WORKTREE_INVENTORY_PERIODIC_MS
    }
    yield* awaitHostBackgroundTurn
    if (state.isDraining()) {
      state.inventoryRefreshing = false
      return WORKTREE_INVENTORY_PERIODIC_MS
    }
    let scanWaitMs = nextBackgroundScanWaitMs(state)
    if (scanWaitMs === 0) {
      const refreshed = yield* scanAndStore(state, true)
      if (refreshed !== null) emitInventoryChanged(state, true)
      scanWaitMs = nextBackgroundScanWaitMs(state)
    } else {
      state.inventoryRefreshing = false
    }
    if (state.snapshot === null || state.isDraining()) return WORKTREE_INVENTORY_PERIODIC_MS
    const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
    if (space === null) return scanWaitMs
    const forceNow = state.forceSpaceAll
    state.forceSpaceAll = false
    const spaceWaitMs = yield* warmWorktreeSpaceEntries(state.snapshot.inventory.entries, space, {
      now: state.now,
      isDraining: state.isDraining,
      periodicMs: WORKTREE_INVENTORY_PERIODIC_MS,
      settleUntil: state.settleUntil,
      forceNow,
      onProgress: () => emitInventoryChanged(state, false),
      onFinished: (measuredAny) => {
        if (measuredAny || forceNow) emitInventoryChanged(state, true)
      },
      setSpaceRefreshing: (refreshing) => {
        state.spaceRefreshing = refreshing
      },
    })
    return state.forceSpaceAll || state.uiRequestedRefresh ? 0 : Math.min(scanWaitMs, spaceWaitMs)
  })
}

export function createWorktreeInventoryCache(
  options: {
    readonly now?: () => number
    readonly publish?: (revision: number) => void
    readonly isDraining?: () => boolean
  } = {},
) {
  const state: InventoryCacheState = {
    now: options.now ?? Date.now,
    publish:
      options.publish ??
      ((revision) => publishSessionHostEvent({ kind: 'worktree-inventory-changed', revision })),
    isDraining:
      options.isDraining ?? (() => tryGetSessionHostEventRuntime()?.liveness.isDraining() ?? false),
    settleUntil: new Map(),
    wake: { waiters: new Set(), pending: false },
    ...initialInventoryCacheFlags(),
    revision: 0,
    lastPublishedAt: 0,
  }
  const markWorktreeMutated = (worktreePath: string, space?: WorktreeSpaceServiceShape) => {
    const resolved = platformPath().resolve(worktreePath)
    markDirty(state)
    state.settleUntil.set(resolved, state.now() + WORKTREE_SPACE_SETTLE_MS)
    if (space) void Effect.runPromise(space.markDirty(resolved)).catch(() => undefined)
    raiseWake(state.wake)
  }
  return {
    setBackgroundRunning: (running: boolean) => {
      state.backgroundRunning = running
    },
    isUiRecentlyActive: () => isUiRecentlyActive(state),
    waitForWake: (timeoutMs: number) => waitForWake(state.wake, timeoutMs),
    markInventoryDirty: () => {
      markDirty(state)
      raiseWake(state.wake)
    },
    markKnownWorktreeGitDirty: (workingPath: string) => {
      if (state.snapshot === null) return
      const resolved = platformPath().resolve(workingPath)
      const known = state.snapshot.inventory.entries.some(
        (entry) => platformPath().resolve(entry.path) === resolved,
      )
      if (!known) return
      markDirty(state)
      raiseWake(state.wake)
    },
    markWorktreeMutated,
    markSessionRunSettled: (sessionId: string, space?: WorktreeSpaceServiceShape) => {
      markDirty(state)
      for (const entry of state.snapshot?.inventory.entries ?? []) {
        if (entry.sessions.some((s) => s.sessionId === sessionId)) {
          markWorktreeMutated(entry.path, space)
        }
      }
      raiseWake(state.wake)
    },
    noteWorktreeRemoved: (worktreePath: string) => {
      const resolved = platformPath().resolve(worktreePath)
      markDirty(state)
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
          emitInventoryChanged(state, true)
        }
      }
      raiseWake(state.wake)
    },
    noteSpaceMeasured: () => emitInventoryChanged(state, false),
    reset: () => {
      Object.assign(state, initialInventoryCacheFlags())
      state.settleUntil.clear()
      state.wake.pending = false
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
      if (workingPath) hostWorktreeInventoryCache.markKnownWorktreeGitDirty(workingPath)
      else hostWorktreeInventoryCache.markInventoryDirty()
    })
    const unsubscribeEvents = subscribeSessionHostEvents((payload) => {
      if (payload.kind === 'session-list-changed' && payload.catalogOnly !== true) {
        hostWorktreeInventoryCache.markInventoryDirty()
        return
      }
      if (payload.kind !== 'session-state-changed') return
      if (payload.operation === 'run-started' && hostWorktreeInventoryCache.isUiRecentlyActive()) {
        hostWorktreeInventoryCache.markInventoryDirty()
      }
      if (payload.operation === 'run-settled') {
        hostWorktreeInventoryCache.markSessionRunSettled(payload.sessionId, space)
      }
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        hostWorktreeInventoryCache.setBackgroundRunning(false)
        unsubscribeGit()
        unsubscribeEvents()
        if (space) void Effect.runPromise(space.slim()).catch(() => undefined)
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

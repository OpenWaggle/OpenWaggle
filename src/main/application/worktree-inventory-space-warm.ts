import type { WorktreeInventory, WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import * as Cause from 'effect/Cause'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { platformPath } from '../platform/platform-services'
import {
  WORKTREE_SPACE_ARCHIVED_CACHE_MS,
  WORKTREE_SPACE_CACHE_MS,
  type WorktreeSpaceServiceShape,
} from '../ports/worktree-space-service'
import { awaitHostBackgroundTurn } from './host-background-turn'
import { listWorktreeInventory } from './worktree-inventory'

/** Gentle pause between background walks so a large cold warm never saturates disk I/O. */
const BACKGROUND_SPACE_PACE_MS = 100
/** Poll interval for interrupting an active background worker walk when the Host begins draining. */
const DRAIN_WATCH_INTERVAL_MS = 200

export const WORKTREE_INVENTORY_FRESH_MS = 30_000
export const WORKTREE_INVENTORY_IDLE_COOLDOWN_MS = 120_000
export const WORKTREE_INVENTORY_UI_ACTIVE_MS = 300_000
export const WORKTREE_INVENTORY_PERIODIC_MS = 600_000

export interface WakeSignal {
  readonly waiters: Set<() => void>
  pending: boolean
}

export type ForegroundScanOutcome =
  | { readonly ok: true; readonly value: WorktreeInventory }
  | { readonly ok: false; readonly error: unknown }

export interface InventoryCacheState {
  readonly now: () => number
  readonly publish: (revision: number) => void
  readonly isDraining: () => boolean
  readonly settleUntil: Map<string, number>
  readonly wake: WakeSignal
  snapshot: { readonly inventory: WorktreeInventory; readonly computedAt: number } | null
  inventoryDirty: boolean
  inventoryDirtySeq: number
  uiRequestedRefresh: boolean
  inventoryRefreshing: boolean
  spaceRefreshing: boolean
  forceSpaceAll: boolean
  backgroundRunning: boolean
  activeScan: boolean
  foregroundScanWaiters: ((outcome: ForegroundScanOutcome) => void)[] | null
  lastUiReadAt: number
  lastBackgroundScanAt: number
  revision: number
  lastPublishedAt: number
}

function spaceFreshnessWindow(entry: WorktreeInventoryEntry) {
  return entry.archivedAt !== null && entry.group !== 'in-use'
    ? WORKTREE_SPACE_ARCHIVED_CACHE_MS
    : WORKTREE_SPACE_CACHE_MS
}

interface WarmSpaceContext {
  readonly now: () => number
  readonly isDraining: () => boolean
  readonly periodicMs: number
  readonly settleUntil: Map<string, number>
  readonly forceNow: boolean
  readonly onProgress: () => void
  readonly onFinished: (measuredAny: boolean) => void
  readonly setSpaceRefreshing: (refreshing: boolean) => void
}

function collectSpaceCandidates(
  entries: readonly WorktreeInventoryEntry[],
  space: WorktreeSpaceServiceShape,
  context: WarmSpaceContext,
) {
  return Effect.gen(function* () {
    const candidates: { readonly entry: WorktreeInventoryEntry; readonly unmeasured: boolean }[] =
      []
    let nextWakeMs = context.periodicMs
    const currentNow = context.now()
    for (const entry of entries) {
      if (!context.forceNow && entry.sessions.some((session) => session.running)) continue
      const deadline = context.settleUntil.get(platformPath().resolve(entry.path))
      if (!context.forceNow && deadline !== undefined && currentNow < deadline) {
        nextWakeMs = Math.min(nextWakeMs, Math.max(BACKGROUND_SPACE_PACE_MS, deadline - currentNow))
        continue
      }
      const existing = yield* space.cached(entry.path, Number.POSITIVE_INFINITY)
      const stale =
        existing === null || currentNow - existing.measuredAt >= spaceFreshnessWindow(entry)
      if (context.forceNow || (yield* space.isDirty(entry.path)) || stale) {
        candidates.push({ entry, unmeasured: existing === null })
      }
    }
    candidates.sort((left, right) => Number(right.unmeasured) - Number(left.unmeasured))
    return { candidates, nextWakeMs }
  })
}

function waitForDrain(isDraining: () => boolean) {
  return Effect.callback<void>((resume) => {
    if (isDraining()) {
      resume(Effect.void)
      return
    }
    const interval = setInterval(() => {
      if (!isDraining()) return
      clearInterval(interval)
      resume(Effect.void)
    }, DRAIN_WATCH_INTERVAL_MS)
    interval.unref()
    return Effect.sync(() => clearInterval(interval))
  })
}

export function initialInventoryCacheFlags() {
  return {
    snapshot: null,
    inventoryDirty: true,
    inventoryDirtySeq: 1,
    uiRequestedRefresh: false,
    inventoryRefreshing: false,
    spaceRefreshing: false,
    forceSpaceAll: false,
    backgroundRunning: false,
    activeScan: false,
    foregroundScanWaiters: null,
    lastUiReadAt: Number.NEGATIVE_INFINITY,
    lastBackgroundScanAt: Number.NEGATIVE_INFINITY,
  } as const
}

export const isUiRecentlyActive = (state: InventoryCacheState) =>
  state.now() - state.lastUiReadAt < WORKTREE_INVENTORY_UI_ACTIVE_MS

export function nextBackgroundScanWaitMs(state: InventoryCacheState) {
  if (state.snapshot === null || state.uiRequestedRefresh) return 0
  const ageMs = state.now() - state.snapshot.computedAt
  if (ageMs >= WORKTREE_INVENTORY_PERIODIC_MS) return 0
  if (!state.inventoryDirty) return Math.max(0, WORKTREE_INVENTORY_PERIODIC_MS - ageMs)
  const cooldownMs = isUiRecentlyActive(state)
    ? WORKTREE_INVENTORY_FRESH_MS
    : WORKTREE_INVENTORY_IDLE_COOLDOWN_MS
  return Math.max(0, cooldownMs - (state.now() - state.lastBackgroundScanAt))
}

/** Raises a sticky wake signal and resolves any currently sleeping waiters. */
export function raiseWake(wake: WakeSignal) {
  wake.pending = true
  for (const resolve of [...wake.waiters]) {
    wake.waiters.delete(resolve)
    resolve()
  }
}

/** Sleeps until `timeoutMs` or a sticky wake signal fires. */
export function waitForWake(wake: WakeSignal, timeoutMs: number) {
  return Effect.callback<void>((resume) => {
    if (wake.pending || timeoutMs <= 0) {
      wake.pending = false
      resume(Effect.void)
      return
    }
    const done = () => {
      clearTimeout(timer)
      wake.waiters.delete(done)
      wake.pending = false
      resume(Effect.void)
    }
    const timer = setTimeout(done, timeoutMs)
    timer.unref()
    wake.waiters.add(done)
    return Effect.sync(() => {
      clearTimeout(timer)
      wake.waiters.delete(done)
    })
  })
}

/** Prunes persisted space and settle entries only after a problem-free cross-project scan. */
export function pruneWorktreeCache(
  settleUntil: Map<string, number>,
  inventory: WorktreeInventory,
  space: WorktreeSpaceServiceShape | null,
) {
  if (inventory.problems.length > 0) return Effect.void
  const validPaths = new Set(inventory.entries.map((entry) => platformPath().resolve(entry.path)))
  for (const trackedPath of [...settleUntil.keys()]) {
    if (!validPaths.has(trackedPath)) settleUntil.delete(trackedPath)
  }
  return space === null ? Effect.void : space.prune(validPaths)
}

/** Runs one live foreground scan and coalesces concurrent Refresh calls onto the same scan. */
export function runForegroundScan(
  state: InventoryCacheState,
  space: WorktreeSpaceServiceShape | null,
) {
  return Effect.gen(function* () {
    if (state.foregroundScanWaiters !== null) {
      const waiters = state.foregroundScanWaiters
      return yield* Effect.callback<WorktreeInventory, unknown>((resume) => {
        const onOutcome = (o: ForegroundScanOutcome) =>
          resume(o.ok ? Effect.succeed(o.value) : Effect.fail(o.error))
        waiters.push(onOutcome)
        return Effect.sync(() => {
          const i = waiters.indexOf(onOutcome)
          if (i >= 0) waiters.splice(i, 1)
        })
      })
    }
    const waiters: ((outcome: ForegroundScanOutcome) => void)[] = []
    state.foregroundScanWaiters = waiters
    const startedAt = state.now()
    const dirtySeq = state.inventoryDirtySeq
    let notified = false
    const notifyAll = (outcome: ForegroundScanOutcome) => {
      if (notified) return
      notified = true
      if (state.foregroundScanWaiters === waiters) state.foregroundScanWaiters = null
      for (const notify of waiters) notify(outcome)
    }
    return yield* Effect.gen(function* () {
      const fresh = yield* listWorktreeInventory(startedAt)
      if (state.snapshot === null || startedAt >= state.snapshot.computedAt) {
        state.snapshot = { inventory: fresh, computedAt: startedAt }
      }
      state.lastBackgroundScanAt = state.now()
      state.uiRequestedRefresh = false
      if (state.inventoryDirtySeq === dirtySeq) state.inventoryDirty = false
      yield* pruneWorktreeCache(state.settleUntil, fresh, space)
      notifyAll({ ok: true, value: fresh })
      return fresh
    }).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (exit._tag === 'Failure') {
            notifyAll({ ok: false, error: new Error(Cause.pretty(exit.cause)) })
          }
        }),
      ),
    )
  })
}

/** Attaches any cached or persisted Reclaimable space onto each entry without waking disk I/O. */
export function withCachedWorktreeSpace(
  inventory: WorktreeInventory,
  space: WorktreeSpaceServiceShape | null,
) {
  if (space === null) return Effect.succeed(inventory)
  return Effect.forEach(inventory.entries, (entry) =>
    space.cached(entry.path, Number.POSITIVE_INFINITY).pipe(
      Effect.map((cached) =>
        cached === null
          ? entry
          : ({
              ...entry,
              reclaimableSpace: { path: entry.path, ...cached },
            } satisfies WorktreeInventoryEntry),
      ),
    ),
  ).pipe(Effect.map((entries) => ({ ...inventory, entries }) satisfies WorktreeInventory))
}

/** Gently warms unmeasured, dirty, or stale worktree space measurements in the background. */
export function warmWorktreeSpaceEntries(
  entries: readonly WorktreeInventoryEntry[],
  space: WorktreeSpaceServiceShape,
  context: WarmSpaceContext,
) {
  return Effect.gen(function* () {
    const { candidates, nextWakeMs } = yield* collectSpaceCandidates(entries, space, context)
    if (candidates.length === 0) return nextWakeMs
    context.setSpaceRefreshing(true)
    let measuredAny = false
    try {
      for (let index = 0; index < candidates.length; index += 1) {
        if (context.isDraining()) break
        yield* awaitHostBackgroundTurn
        if (context.isDraining()) break
        if (index > 0) yield* Effect.sleep(Duration.millis(BACKGROUND_SPACE_PACE_MS))
        const item = candidates[index]
        if (!item) continue
        context.settleUntil.delete(platformPath().resolve(item.entry.path))
        const force = context.forceNow || (yield* space.isDirty(item.entry.path))
        const outcome = yield* Effect.result(
          Effect.raceFirst(
            space.measure(item.entry.path, {
              priority: 'background',
              force,
              maxAgeMs: spaceFreshnessWindow(item.entry),
            }),
            waitForDrain(context.isDraining).pipe(
              Effect.andThen(Effect.fail(new Error('Host is draining.'))),
            ),
          ),
        )
        if (outcome._tag === 'Success') {
          measuredAny = true
          context.onProgress()
        }
      }
    } finally {
      context.setSpaceRefreshing(false)
      context.onFinished(measuredAny)
    }
    return nextWakeMs
  })
}

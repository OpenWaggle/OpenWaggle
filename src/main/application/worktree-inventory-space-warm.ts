import type { WorktreeInventory, WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { platformPath } from '../platform/platform-services'
import {
  WORKTREE_SPACE_ARCHIVED_CACHE_MS,
  WORKTREE_SPACE_CACHE_MS,
  type WorktreeSpaceServiceShape,
} from '../ports/worktree-space-service'
import { awaitHostBackgroundTurn } from './host-background-turn'

/** Gentle pause between background walks so a large cold warm never saturates disk I/O. */
const BACKGROUND_SPACE_PACE_MS = 100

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

/** Sleeps until `timeoutMs` or a wake callback fires. */
export function waitForWake(waiters: Set<() => void>, timeoutMs: number) {
  return Effect.callback<void>((resume) => {
    const done = () => {
      clearTimeout(timer)
      waiters.delete(done)
      resume(Effect.void)
    }
    const timer = setTimeout(done, timeoutMs)
    timer.unref()
    waiters.add(done)
    return Effect.sync(() => {
      clearTimeout(timer)
      waiters.delete(done)
    })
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
        const outcome = yield* Effect.result(
          space.measure(item.entry.path, {
            priority: 'background',
            force: context.forceNow || (yield* space.isDirty(item.entry.path)),
            maxAgeMs: spaceFreshnessWindow(item.entry),
          }),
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

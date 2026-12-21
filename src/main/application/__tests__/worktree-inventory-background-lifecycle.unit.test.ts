import type { WorktreeInventory, WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorktreeSpaceService } from '../../adapters/filesystem-worktree-space-service'
import { WorktreeSpaceService } from '../../ports/worktree-space-service'
import { invalidateGitStatusCache } from '../../services/git-status-cache'
import {
  publishSessionHostEvent,
  subscribeSessionHostEvents,
} from '../../session-host/session-host-events'

const mocks = vi.hoisted(() => ({
  listWorktreeInventory:
    vi.fn<(now?: number, options?: unknown) => Effect.Effect<WorktreeInventory, unknown>>(),
}))

vi.mock('../worktree-inventory', () => ({
  listWorktreeInventory: (now?: number, options?: unknown) =>
    mocks.listWorktreeInventory(now, options),
}))

import {
  createWorktreeInventoryCache,
  hostWorktreeInventoryCache,
  runWorktreeInventoryWarmBackground,
  WORKTREE_INVENTORY_IDLE_COOLDOWN_MS,
} from '../worktree-inventory-background'
import { readWorktreeInventoryOperation } from '../worktree-operations'

function makeEntry(overrides: Partial<WorktreeInventoryEntry> = {}) {
  return {
    path: '/wt/a',
    projectPath: '/repo',
    branch: 'ow/a',
    managed: true,
    sessions: [],
    blockers: [],
    uncommittedChangeCount: 0,
    unpublishedCommitCount: 0,
    archivedAt: null,
    group: 'safe',
    attention: [],
    automaticRemoval: { kind: 'not-applicable' },
    ...overrides,
  } satisfies WorktreeInventoryEntry
}

function makeInventory(entries: readonly WorktreeInventoryEntry[]) {
  return {
    projects: [{ projectPath: '/repo', name: 'repo', opened: true }],
    entries,
    problems: [],
  } satisfies WorktreeInventory
}

function run<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  space: ReturnType<typeof createWorktreeSpaceService>,
) {
  const provided = effect.pipe(Effect.provide(Layer.succeed(WorktreeSpaceService, space)))
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof provided>(provided))
}

beforeEach(() => {
  mocks.listWorktreeInventory.mockReset()
})

describe('Worktree inventory background warmer concurrency and lifecycle', () => {
  it('preserves a manual Refresh wake raised mid-pass so the forced pass runs immediately', async () => {
    const now = 10_000
    let releaseFirstWalk!: () => void
    const firstWalkGate = new Promise<void>((resolve) => {
      releaseFirstWalk = resolve
    })
    let walkCalls = 0
    const space = createWorktreeSpaceService({
      now: () => now,
      measure: async () => {
        walkCalls += 1
        if (walkCalls === 1) await firstWalkGate
        return walkCalls * 100
      },
    })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    cache.setBackgroundRunning(true)
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])),
    )

    const pass = run(cache.runWarmPass(), space)
    await Promise.resolve()
    await Promise.resolve()
    // Manual Refresh arrives while the initial warm pass is walking disk.
    const refreshed = await run(cache.readForUi({ refresh: true }), space)
    expect(refreshed.refreshing).toBe(true)

    releaseFirstWalk()
    const nextWaitMs = await pass
    // Must not sleep for 10 minutes; next pass runs immediately (0 ms) and waitForWake is sticky.
    expect(nextWaitMs).toBe(0)
    await run(cache.waitForWake(600_000), space)

    await run(cache.runWarmPass(), space)
    const after = await run(cache.readForUi(), space)
    expect(after.refreshing).toBe(false)
    expect(after.entries[0]?.reclaimableSpace?.reclaimableBytes).toBe(200)
  })

  it('coalesces concurrent Refresh scans, skips prune on problems, and preserves mid-scan dirtiness', async () => {
    let now = 10_000
    let releaseScan!: () => void
    const scanGate = new Promise<void>((resolve) => {
      releaseScan = resolve
    })
    const space = createWorktreeSpaceService({ now: () => now, measure: async () => 500 })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    await Effect.runPromise(space.measure('/wt/kept'))

    mocks.listWorktreeInventory.mockImplementationOnce(() =>
      Effect.promise(async () => {
        await scanGate
        return {
          projects: [],
          entries: [],
          problems: ['Could not load cleanup recovery: offline'],
        }
      }),
    )

    const first = run(cache.readForUi({ refresh: true }), space)
    const second = run(cache.readForUi({ refresh: true }), space)
    await Promise.resolve()
    cache.markInventoryDirty()
    releaseScan()
    await Promise.all([first, second])

    // Concurrent refresh clicks shared one live scan, and problems prevented pruning cached space.
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    await expect(
      Effect.runPromise(space.cached('/wt/kept', Number.POSITIVE_INFINITY)),
    ).resolves.toMatchObject({ reclaimableBytes: 500 })

    // Mid-scan dirty invalidation stays within the active-UI cooldown, then triggers at 30 s.
    cache.setBackgroundRunning(true)
    const withinCooldown = await run(cache.readForUi(), space)
    expect(withinCooldown.refreshing).toBe(false)
    now += 30_000
    const afterCooldown = await run(cache.readForUi(), space)
    expect(afterCooldown.refreshing).toBe(true)
  })

  it('clears coalesced waiters and allows later Refresh calls when a foreground leader is interrupted', async () => {
    const space = createWorktreeSpaceService({ now: () => 10_000, measure: async () => 100 })
    const cache = createWorktreeInventoryCache({ now: () => 10_000, publish: () => undefined })
    mocks.listWorktreeInventory
      .mockImplementationOnce(() => Effect.never)
      .mockImplementationOnce(() => Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])))

    const controller = new AbortController()
    const leaderProvided = cache
      .readForUi({ refresh: true })
      .pipe(Effect.provide(Layer.succeed(WorktreeSpaceService, space)))
    const leader = Effect.runPromise(
      fromAny<Effect.Effect<WorktreeInventory, unknown>, typeof leaderProvided>(leaderProvided),
      { signal: controller.signal },
    )
    const follower = run(cache.readForUi({ refresh: true }), space)
    await Promise.resolve()

    controller.abort()
    await expect(leader).rejects.toThrow()
    await expect(follower).rejects.toThrow()

    // Subsequent Refresh must not hang on stale foregroundScanWaiters.
    const recovered = await run(cache.readForUi({ refresh: true }), space)
    expect(recovered.entries.map((entry) => entry.path)).toEqual(['/wt/a'])
  })

  it('forwards the leader error to coalesced followers and ignores an older scan finishing after a newer one', async () => {
    let now = 10_000
    const space = createWorktreeSpaceService({ now: () => now, measure: async () => 500 })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })

    // Coalesced follower receives the leader's original failure error.
    let releaseFailure!: () => void
    const failureGate = new Promise<void>((resolve) => {
      releaseFailure = resolve
    })
    const boom = new Error('scan exploded')
    mocks.listWorktreeInventory.mockImplementationOnce(() =>
      Effect.promise(() => failureGate).pipe(Effect.andThen(Effect.fail(boom))),
    )
    const leaderFail = run(cache.readForUi({ refresh: true }), space)
    const followerFail = run(cache.readForUi({ refresh: true }), space)
    await Promise.resolve()
    releaseFailure()
    await expect(leaderFail).rejects.toThrow('scan exploded')
    await expect(followerFail).rejects.toThrow('scan exploded')

    // Older background scan finishing after a newer foreground scan must not prune newer worktrees.
    let olderScanStarted!: () => void
    const olderStarted = new Promise<void>((resolve) => {
      olderScanStarted = resolve
    })
    let releaseOlderScan!: () => void
    const olderGate = new Promise<void>((resolve) => {
      releaseOlderScan = resolve
    })
    mocks.listWorktreeInventory
      .mockImplementationOnce(() =>
        Effect.promise(async () => {
          olderScanStarted()
          await olderGate
          return makeInventory([makeEntry({ path: '/wt/old' })])
        }),
      )
      .mockImplementationOnce(() =>
        Effect.succeed(
          makeInventory([makeEntry({ path: '/wt/old' }), makeEntry({ path: '/wt/new' })]),
        ),
      )

    const olderBg = run(cache.runWarmPass(), space)
    await olderStarted
    now += 5_000
    await Effect.runPromise(space.measure('/wt/new'))
    await run(cache.readForUi({ refresh: true }), space)
    releaseOlderScan()
    await olderBg

    await expect(
      Effect.runPromise(space.cached('/wt/new', Number.POSITIVE_INFINITY)),
    ).resolves.toMatchObject({ reclaimableBytes: 500 })
    const latest = await run(cache.readForUi(), space)
    expect(latest.entries.map((entry) => entry.path)).toEqual(['/wt/old', '/wt/new'])
  })

  it('enforces idle cooldown on background dirty scans and ignores non-worktree git invalidations', async () => {
    let now = 10_000
    const measure = vi.fn(async () => 300)
    const space = createWorktreeSpaceService({ now: () => now, measure })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])),
    )

    await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    expect(measure).toHaveBeenCalledTimes(1)

    // Plain git invalidation on a main checkout is ignored; on a known worktree it never dirties space.
    cache.markKnownWorktreeGitDirty('/repo')
    cache.markKnownWorktreeGitDirty('/wt/a')
    await expect(Effect.runPromise(space.isDirty('/wt/a'))).resolves.toBe(false)

    // Within the idle cooldown, background pass defers the git scan instead of hammering git.
    now += 5_000
    const deferredMs = await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    expect(deferredMs).toBeLessThanOrEqual(WORKTREE_INVENTORY_IDLE_COOLDOWN_MS)

    now += WORKTREE_INVENTORY_IDLE_COOLDOWN_MS
    await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid worktrees:inventory options inside Effect and isolates failing host observers', async () => {
    const space = createWorktreeSpaceService({ measure: async () => 1 })
    const effect = readWorktreeInventoryOperation({ refresh: 'nope' })
    await expect(run(effect, space)).rejects.toThrow()

    const seen: string[] = []
    const unsubBad = subscribeSessionHostEvents(() => {
      throw new Error('observer boom')
    })
    const unsubGood = subscribeSessionHostEvents((payload) => {
      seen.push(payload.kind)
    })
    try {
      expect(() =>
        publishSessionHostEvent({ kind: 'worktree-inventory-changed', revision: 1 }),
      ).not.toThrow()
      expect(seen).toEqual(['worktree-inventory-changed'])
    } finally {
      unsubBad()
      unsubGood()
    }
  })

  it('subscribes and cleans up in runWorktreeInventoryWarmBackground', async () => {
    hostWorktreeInventoryCache.reset()
    const slim = vi.fn(() => Effect.void)
    const space = { ...createWorktreeSpaceService({ measure: async () => 1 }), slim }
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])),
    )

    await run(
      Effect.scoped(
        Effect.gen(function* () {
          yield* runWorktreeInventoryWarmBackground
          yield* Effect.yieldNow
          invalidateGitStatusCache('/repo')
          publishSessionHostEvent({
            kind: 'session-list-changed',
            change: 'created',
            sessionId: 's1',
          })
        }),
      ),
      space,
    )

    expect(slim).toHaveBeenCalledTimes(1)
    hostWorktreeInventoryCache.reset()
  })
})

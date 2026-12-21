import type { WorktreeInventory, WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createWorktreeSpaceService,
  WORKTREE_SPACE_ARCHIVED_CACHE_MS,
  WORKTREE_SPACE_CACHE_MS,
} from '../../adapters/filesystem-worktree-space-service'
import { WorktreeSpaceService } from '../../ports/worktree-space-service'

const mocks = vi.hoisted(() => ({
  listWorktreeInventory:
    vi.fn<(now?: number, options?: unknown) => Effect.Effect<WorktreeInventory>>(),
}))

vi.mock('../worktree-inventory', () => ({
  listWorktreeInventory: (now?: number, options?: unknown) =>
    mocks.listWorktreeInventory(now, options),
}))

import {
  createWorktreeInventoryCache,
  WORKTREE_INVENTORY_FRESH_MS,
  WORKTREE_SPACE_SETTLE_MS,
} from '../worktree-inventory-background'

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

describe('Worktree inventory background warmer and warm cache (ADR 0060)', () => {
  it('warms inventory and space in the background, then serves Settings immediately with cached space', async () => {
    let now = 10_000
    const events: number[] = []
    const measure = vi.fn(async (folder: string) => (folder.endsWith('/a') ? 1_024 : 2_048))
    const space = createWorktreeSpaceService({ now: () => now, measure })
    const cache = createWorktreeInventoryCache({
      now: () => now,
      publish: (revision) => events.push(revision),
    })
    cache.setBackgroundRunning(true)
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' }), makeEntry({ path: '/wt/b' })])),
    )

    await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    expect(measure).toHaveBeenCalledTimes(2)
    expect(events.length).toBeGreaterThanOrEqual(2)

    // Opening Settings within the freshness window serves immediately without another scan.
    now += 5_000
    const result = await run(cache.readForUi(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    expect(result.refreshing).toBe(false)
    expect(result.entries.map((entry) => entry.reclaimableSpace?.reclaimableBytes)).toEqual([
      1_024, 2_048,
    ])
  })

  it('serves the warm snapshot immediately when stale and triggers background revalidation', async () => {
    let now = 10_000
    const space = createWorktreeSpaceService({ now: () => now, measure: async () => 500 })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    cache.setBackgroundRunning(true)
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])),
    )

    await run(cache.runWarmPass(), space)
    now += WORKTREE_INVENTORY_FRESH_MS + 1

    const stale = await run(cache.readForUi(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(1)
    expect(stale.refreshing).toBe(true)
    expect(stale.entries[0]?.reclaimableSpace?.reclaimableBytes).toBe(500)

    await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(2)
    const fresh = await run(cache.readForUi(), space)
    expect(fresh.refreshing).toBe(false)
  })

  it('manual Refresh scans live immediately, preserves current sizes while dirty, and re-measures', async () => {
    let now = 10_000
    let diskBytes = 1_000
    const space = createWorktreeSpaceService({ now: () => now, measure: async () => diskBytes })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    cache.setBackgroundRunning(true)
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' })])),
    )

    await run(cache.runWarmPass(), space)
    diskBytes = 4_000
    now += 2_000

    const refreshed = await run(cache.readForUi({ refresh: true }), space)
    expect(mocks.listWorktreeInventory).toHaveBeenCalledTimes(2)
    expect(refreshed.refreshing).toBe(true)
    // Existing size stays visible until the worker finishes the fresh walk.
    expect(refreshed.entries[0]?.reclaimableSpace?.reclaimableBytes).toBe(1_000)

    await run(cache.runWarmPass(), space)
    const updated = await run(cache.readForUi(), space)
    expect(updated.refreshing).toBe(false)
    expect(updated.entries[0]?.reclaimableSpace?.reclaimableBytes).toBe(4_000)
  })

  it('skips running Sessions, honors the settle window, and keeps archived sizes fresh for 24h', async () => {
    let now = 10_000
    const measure = vi.fn(async (_folder: string) => 777)
    const space = createWorktreeSpaceService({ now: () => now, measure })
    const cache = createWorktreeInventoryCache({ now: () => now, publish: () => undefined })
    const archived = makeEntry({ path: '/wt/archived', archivedAt: 1_000, group: 'safe' })
    const active = makeEntry({ path: '/wt/active', archivedAt: null, group: 'in-use' })
    const running = makeEntry({
      path: '/wt/running',
      group: 'in-use',
      sessions: [
        {
          sessionId: 's1',
          title: 'Active run',
          archived: false,
          archivedAt: null,
          running: true,
          owner: true,
        },
      ],
    })
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([archived, active, running])),
    )

    await run(cache.runWarmPass(), space)
    expect(measure).toHaveBeenCalledTimes(2)
    expect(measure.mock.calls.map(([folder]) => folder)).not.toContain('/wt/running')

    // After 2 hours: active worktree (>1h) re-measures, archived (<24h) does not.
    now += WORKTREE_SPACE_CACHE_MS + 1
    await run(cache.runWarmPass(), space)
    expect(measure).toHaveBeenCalledTimes(3)

    // After 25 hours total: archived (>24h) re-measures too.
    now += WORKTREE_SPACE_ARCHIVED_CACHE_MS
    await run(cache.runWarmPass(), space)
    expect(measure).toHaveBeenCalledTimes(5)

    // Mutating a worktree waits for WORKTREE_SPACE_SETTLE_MS before re-measuring.
    cache.markWorktreeMutated('/wt/active', space)
    const wakeMs = await run(cache.runWarmPass(), space)
    expect(measure).toHaveBeenCalledTimes(5)
    expect(wakeMs).toBeLessThanOrEqual(WORKTREE_SPACE_SETTLE_MS)

    now += WORKTREE_SPACE_SETTLE_MS
    await run(cache.runWarmPass(), space)
    expect(measure).toHaveBeenCalledTimes(6)
  })

  it('drops a removed worktree immediately and skips warming while draining', async () => {
    let draining = false
    const events: number[] = []
    const space = createWorktreeSpaceService({ now: () => 1_000, measure: async () => 50 })
    const cache = createWorktreeInventoryCache({
      now: () => 1_000,
      publish: (revision) => events.push(revision),
      isDraining: () => draining,
    })
    mocks.listWorktreeInventory.mockImplementation(() =>
      Effect.succeed(makeInventory([makeEntry({ path: '/wt/a' }), makeEntry({ path: '/wt/b' })])),
    )

    await run(cache.runWarmPass(), space)
    cache.noteWorktreeRemoved('/wt/a')
    const afterRemoval = await run(cache.readForUi(), space)
    expect(afterRemoval.entries.map((entry) => entry.path)).toEqual(['/wt/b'])
    expect(events.length).toBeGreaterThanOrEqual(2)

    draining = true
    const callsBefore = mocks.listWorktreeInventory.mock.calls.length
    await run(cache.runWarmPass(), space)
    expect(mocks.listWorktreeInventory.mock.calls.length).toBe(callsBefore)
  })
})

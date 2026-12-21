import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createWorktreeSpaceService,
  measureReclaimableBytes,
  WORKTREE_SPACE_CACHE_MS,
} from '../filesystem-worktree-space-service'

const FILE_BYTES = 64 * 1024

describe('Reclaimable space of a worktree', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-worktree-space-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('counts files in nested folders and leaves out files hard-linked from elsewhere', async () => {
    const worktree = path.join(root, 'worktree')
    const store = path.join(root, 'store')
    await fs.mkdir(path.join(worktree, 'src', 'deep'), { recursive: true })
    await fs.mkdir(store)
    await fs.writeFile(path.join(worktree, 'src', 'deep', 'own.bin'), Buffer.alloc(FILE_BYTES, 1))
    const onlyOwn = await measureReclaimableBytes(worktree)

    await fs.writeFile(path.join(store, 'shared.bin'), Buffer.alloc(FILE_BYTES, 2))
    await fs.link(path.join(store, 'shared.bin'), path.join(worktree, 'src', 'shared.bin'))
    await fs.symlink(path.join(store, 'shared.bin'), path.join(worktree, 'link.bin'))

    expect(onlyOwn).toBeGreaterThanOrEqual(FILE_BYTES)
    // The hard link frees nothing; the symlink frees only itself, far less than the file.
    expect((await measureReclaimableBytes(worktree)) - onlyOwn).toBeLessThan(FILE_BYTES)
  })

  it('is zero for a path that is not a folder', async () => {
    const file = path.join(root, 'file.txt')
    await fs.writeFile(file, 'x')
    await expect(measureReclaimableBytes(file)).resolves.toBe(0)
  })

  it('reuses a measurement for an hour, then measures again, and forgets on request', async () => {
    let now = 1_000
    const measure = vi.fn(async () => FILE_BYTES)
    const service = createWorktreeSpaceService({ now: () => now, measure })

    const first = await Effect.runPromise(service.measure(root))
    await Effect.runPromise(service.measure(root))
    expect(measure).toHaveBeenCalledTimes(1)
    await expect(Effect.runPromise(service.cached(root))).resolves.toEqual(first)

    now += WORKTREE_SPACE_CACHE_MS
    await expect(Effect.runPromise(service.cached(root))).resolves.toBeNull()
    await Effect.runPromise(service.measure(root))
    expect(measure).toHaveBeenCalledTimes(2)

    await Effect.runPromise(service.forget(root))
    await expect(Effect.runPromise(service.cached(root))).resolves.toBeNull()
  })

  it('walks one worktree at a time and shares a walk already under way', async () => {
    const order: string[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const measure = vi.fn(async (folder: string) => {
      order.push(`start ${path.basename(folder)}`)
      if (path.basename(folder) === 'a') await gate
      order.push(`end ${path.basename(folder)}`)
      return 1
    })
    const service = createWorktreeSpaceService({ measure })

    const a = Effect.runPromise(service.measure(path.join(root, 'a')))
    const again = Effect.runPromise(service.measure(path.join(root, 'a')))
    const b = Effect.runPromise(service.measure(path.join(root, 'b')))
    await Promise.resolve()
    release()
    await Promise.all([a, again, b])

    expect(measure).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b'])
  })

  it('does not cache a walk that a removal overtook', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createWorktreeSpaceService({ measure: async () => gate.then(() => 1) })

    const walk = Effect.runPromise(service.measure(root))
    await Effect.runPromise(service.forget(root))
    release()
    await walk

    await expect(Effect.runPromise(service.cached(root))).resolves.toBeNull()
  })

  it('reports a folder it cannot read as a failure', async () => {
    const service = createWorktreeSpaceService()
    await expect(Effect.runPromise(service.measure(path.join(root, 'missing')))).rejects.toThrow(
      /Could not measure/,
    )
  })

  it('persists measurements across service instances and prunes removed worktrees', async () => {
    const cacheFile = path.join(root, 'worktree-removal', 'space-cache.json')
    const now = 5_000
    const firstService = createWorktreeSpaceService({
      now: () => now,
      measure: async (folder) => (folder.endsWith('a') ? 100 : 200),
      resolveCacheFile: () => cacheFile,
      flushDebounceMs: 1,
    })

    await Effect.runPromise(firstService.measure(path.join(root, 'a')))
    await Effect.runPromise(firstService.measure(path.join(root, 'b')))
    await Effect.runPromise(firstService.slim())

    // A restarted service loads persisted sizes immediately without walking disk again.
    const measureAfterRestart = vi.fn(async () => 999)
    const restarted = createWorktreeSpaceService({
      now: () => now + 60_000,
      measure: measureAfterRestart,
      resolveCacheFile: () => cacheFile,
    })
    await expect(
      Effect.runPromise(restarted.cached(path.join(root, 'a'), Number.POSITIVE_INFINITY)),
    ).resolves.toEqual({ reclaimableBytes: 100, measuredAt: 5_000 })
    expect(measureAfterRestart).not.toHaveBeenCalled()

    await Effect.runPromise(restarted.prune(new Set([path.join(root, 'a')])))
    await expect(
      Effect.runPromise(restarted.cached(path.join(root, 'b'), Number.POSITIVE_INFINITY)),
    ).resolves.toBeNull()

    // Corrupt JSON on disk is ignored cleanly without breaking reads.
    await fs.writeFile(cacheFile, '{not valid json', 'utf8')
    const recovered = createWorktreeSpaceService({
      now: () => now,
      measure: async () => 42,
      resolveCacheFile: () => cacheFile,
    })
    await expect(
      Effect.runPromise(recovered.cached(path.join(root, 'a'), Number.POSITIVE_INFINITY)),
    ).resolves.toBeNull()
  })

  it('keeps a dirty measurement readable while forcing the next measure to re-walk', async () => {
    let size = 100
    const service = createWorktreeSpaceService({ now: () => 1_000, measure: async () => size })
    await Effect.runPromise(service.measure(root))
    size = 250

    await Effect.runPromise(service.markDirty(root))
    await expect(Effect.runPromise(service.isDirty(root))).resolves.toBe(true)
    await expect(Effect.runPromise(service.cached(root))).resolves.toEqual({
      reclaimableBytes: 100,
      measuredAt: 1_000,
    })

    await expect(Effect.runPromise(service.measure(root))).resolves.toEqual({
      reclaimableBytes: 250,
      measuredAt: 1_000,
    })
    await expect(Effect.runPromise(service.isDirty(root))).resolves.toBe(false)
  })

  it('lets a foreground measurement preempt an active background walk', async () => {
    const order: string[] = []
    const { WorktreeSpaceWalkCancelledError } =
      await import('../filesystem-worktree-space-worker-client')
    let backgroundStarted!: () => void
    const bgStarted = new Promise<void>((resolve) => {
      backgroundStarted = resolve
    })
    let bgAttempts = 0
    const service = createWorktreeSpaceService({
      measure: async (folder, signal) => {
        const name = path.basename(folder)
        if (name === 'bg') {
          bgAttempts += 1
          if (bgAttempts === 1) {
            order.push('bg-start-1')
            backgroundStarted()
            return await new Promise<number>((_resolve, reject) => {
              signal?.addEventListener('abort', () => {
                order.push('bg-aborted')
                reject(new WorktreeSpaceWalkCancelledError())
              })
            })
          }
          order.push('bg-finish-2')
          return 10
        }
        order.push('fg-finish')
        return 20
      },
    })

    const bgPromise = Effect.runPromise(
      service.measure(path.join(root, 'bg'), { priority: 'background' }),
    )
    await bgStarted
    const fgPromise = Effect.runPromise(
      service.measure(path.join(root, 'fg'), { priority: 'foreground' }),
    )

    await expect(fgPromise).resolves.toMatchObject({ reclaimableBytes: 20 })
    await expect(bgPromise).resolves.toMatchObject({ reclaimableBytes: 10 })
    expect(order).toEqual(['bg-start-1', 'bg-aborted', 'fg-finish', 'bg-finish-2'])
  })

  it('keeps a worktree dirty when markDirty arrives mid-walk and prunes stale dirty paths', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createWorktreeSpaceService({
      now: () => 1_000,
      measure: async () => {
        await gate
        return 500
      },
    })
    const walk = Effect.runPromise(service.measure(root))
    await Promise.resolve()
    await Effect.runPromise(service.markDirty(root))
    release()
    await walk
    await expect(Effect.runPromise(service.isDirty(root))).resolves.toBe(true)

    const ghost = path.join(root, 'ghost')
    await Effect.runPromise(service.markDirty(ghost))
    await Effect.runPromise(service.prune(new Set([root])))
    await expect(Effect.runPromise(service.isDirty(ghost))).resolves.toBe(false)
  })

  it('aborts an active walk when its Effect fiber is interrupted', async () => {
    const { WorktreeSpaceWalkCancelledError } =
      await import('../filesystem-worktree-space-worker-client')
    let aborted = false
    let started!: () => void
    const walkStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const service = createWorktreeSpaceService({
      measure: async (_folder, signal) => {
        started()
        return await new Promise<number>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            aborted = true
            reject(new WorktreeSpaceWalkCancelledError())
          })
        })
      },
    })
    const controller = new AbortController()
    const running = Effect.runPromise(service.measure(root), { signal: controller.signal })
    await walkStarted
    controller.abort()
    await expect(running).rejects.toThrow()
    expect(aborted).toBe(true)
  })
})

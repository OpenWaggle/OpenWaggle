import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lockDirectory, withDirectoryLock } from '../directory-lock'

const REBUILD_MS = 60

describe('directory lock', () => {
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  })

  it('runs operations started together one after the other', async () => {
    // Regression: three `bun run dev:debug` started at once in one checkout ran node-gyp in the
    // same build directories, and two failed with EEXIST and ENOENT.
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-directory-lock-'))
    roots.push(root)
    // The directory does not exist yet, as a fresh checkout's cache directory does not.
    const cacheDirectory = path.join(root, 'node_modules', '.cache', 'native-rebuild')
    const events: string[] = []
    const onWait = vi.fn()
    const rebuild = (name: string) =>
      withDirectoryLock(
        cacheDirectory,
        async () => {
          events.push(`${name} start`)
          await new Promise((resolve) => setTimeout(resolve, REBUILD_MS))
          events.push(`${name} end`)
          return name
        },
        { waitAttempts: 100, retryIntervalMs: 10, onWait },
      )

    await expect(Promise.all([rebuild('first'), rebuild('second')])).resolves.toEqual([
      'first',
      'second',
    ])

    // Whichever took the lock first finished before the other started.
    expect([
      ['first start', 'first end', 'second start', 'second end'],
      ['second start', 'second end', 'first start', 'first end'],
    ]).toContainEqual(events)
    expect(onWait).toHaveBeenCalledOnce()
  })

  it('releases the lock when the operation fails', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-directory-lock-'))
    roots.push(root)
    const options = { waitAttempts: 0, onWait: vi.fn() }

    await expect(
      withDirectoryLock(root, () => Promise.reject(new Error('node-gyp failed')), options),
    ).rejects.toThrow('node-gyp failed')
    await expect(withDirectoryLock(root, () => Promise.resolve('rebuilt'), options)).resolves.toBe(
      'rebuilt',
    )
    expect(options.onWait).not.toHaveBeenCalled()
  })

  it('gives up when the holder outlasts the wait', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-directory-lock-'))
    roots.push(root)
    const release = await lockDirectory(root, { waitAttempts: 0, onWait: vi.fn() })
    try {
      await expect(
        lockDirectory(root, { waitAttempts: 2, retryIntervalMs: 5, onWait: vi.fn() }),
      ).rejects.toThrow('already being held')
    } finally {
      await release()
    }
  })
})

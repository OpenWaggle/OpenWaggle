import type { RepositoryCloneProgress, RepositoryCloneResult } from '@shared/types/repository-clone'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRepositoryCloneTracker,
  type PreparedBackgroundClone,
} from '../repository-clone-tracker'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makePrepared(overrides: Partial<PreparedBackgroundClone> = {}) {
  const prepared: PreparedBackgroundClone = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets',
    destinationKey: '/work/projects/widgets',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: {
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repository: 'widgets',
    },
    inspect: { status: 'ready', fullPath: '/work/projects/widgets' },
    execute: async () => ({ ok: true, projectPath: '/work/projects/widgets', cloned: true }),
    ...overrides,
  }
  return prepared
}

describe('createRepositoryCloneTracker', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts asynchronously, streams progress, registers project, and prunes after retention', async () => {
    vi.useFakeTimers()
    const events: RepositoryCloneProgress[] = []
    const pending = deferred<RepositoryCloneResult>()
    const progressHolder: { emit?: (progress: RepositoryCloneProgress) => void } = {}
    const registerProject = vi.fn(async (path: string) => path)
    const tracker = createRepositoryCloneTracker({
      now: () => Date.now(),
      doneRetentionMs: 5_000,
      stallAfterMs: 2_000,
      publishProgress: (event) => events.push(event),
      cancelClone: vi.fn(() => true),
      registerProject,
    })

    const started = await tracker.start(
      makePrepared({
        execute: async (_id, onProgress) => {
          progressHolder.emit = onProgress
          return pending.promise
        },
      }),
    )

    expect(started.ok).toBe(true)
    expect(tracker.listActive()).toHaveLength(1)
    expect(tracker.listActive()[0]?.phase).toBe('starting')

    const overlap = await tracker.start(makePrepared({ cloneId: 'clone-2' }))
    expect(overlap).toMatchObject({ ok: false, code: 'folder-exists' })

    vi.advanceTimersByTime(2_100)
    expect(tracker.listActive()[0]?.stalled).toBe(true)

    progressHolder.emit?.({
      operationId: 'clone-1',
      phase: 'receiving',
      percent: 45,
      message: 'Receiving objects: 45% (9/20)',
    })
    expect(tracker.listActive()[0]).toMatchObject({
      phase: 'receiving',
      percent: 45,
      stalled: false,
    })

    pending.resolve({ ok: true, projectPath: '/work/projects/widgets', cloned: true })
    await vi.advanceTimersByTimeAsync(0)

    expect(registerProject).toHaveBeenCalledWith('/work/projects/widgets', '/work/projects')
    expect(tracker.listActive()[0]).toMatchObject({
      phase: 'done',
      percent: 100,
      projectPath: '/work/projects/widgets',
    })
    expect(events.at(-1)?.phase).toBe('done')

    vi.advanceTimersByTime(5_100)
    expect(tracker.listActive()).toEqual([])
  })

  it('adopts an existing clone immediately without running git clone', async () => {
    const execute = vi.fn(async () => ({
      ok: true as const,
      projectPath: '/work/projects/widgets',
      cloned: true,
    }))
    const registerProject = vi.fn(async (path: string) => path)
    const tracker = createRepositoryCloneTracker({
      doneRetentionMs: 0,
      stallAfterMs: 0,
      publishProgress: () => undefined,
      cancelClone: () => false,
      registerProject,
    })

    const started = await tracker.start(
      makePrepared({
        inspect: { status: 'existing-clone', fullPath: '/work/projects/widgets' },
        execute,
      }),
    )

    expect(started).toMatchObject({
      ok: true,
      adopted: true,
      snapshot: { phase: 'done', projectPath: '/work/projects/widgets' },
    })
    expect(execute).not.toHaveBeenCalled()
    expect(registerProject).toHaveBeenCalledOnce()
  })

  it('supports cancel, retry after failure/cancel, and dismiss', async () => {
    let attempt = 0
    const pendingFirst = deferred<RepositoryCloneResult>()
    const pendingSecond = deferred<RepositoryCloneResult>()
    const cancelClone = vi.fn(() => {
      pendingFirst.resolve({ ok: false, code: 'cancelled', message: 'Clone cancelled.' })
      return true
    })
    const tracker = createRepositoryCloneTracker({
      doneRetentionMs: 0,
      stallAfterMs: 0,
      publishProgress: () => undefined,
      cancelClone,
      registerProject: async (path) => path,
    })

    const started = await tracker.start(
      makePrepared({
        execute: () => {
          attempt += 1
          return attempt === 1 ? pendingFirst.promise : pendingSecond.promise
        },
      }),
    )
    expect(started.ok).toBe(true)

    expect(tracker.cancel('clone-1')).toBe(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(tracker.listActive()[0]?.phase).toBe('cancelled')

    const retried = await tracker.retry('clone-1')
    expect(retried).toMatchObject({ ok: true, snapshot: { phase: 'starting' } })

    pendingSecond.resolve({ ok: false, code: 'network', message: 'Network unreachable.' })
    await Promise.resolve()
    await Promise.resolve()
    expect(tracker.listActive()[0]).toMatchObject({
      phase: 'failed',
      errorCode: 'network',
      error: 'Network unreachable.',
    })

    expect(tracker.dismiss('clone-1')).toBe(true)
    expect(tracker.listActive()).toEqual([])
  })
})

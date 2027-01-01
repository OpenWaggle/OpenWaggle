import type { RepositoryCloneResult } from '@shared/types/repository-clone'
import { describe, expect, it, vi } from 'vitest'
import {
  createRepositoryCloneTracker,
  type PreparedBackgroundClone,
} from '../repository-clone-tracker'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function prepared(execute: PreparedBackgroundClone['execute']) {
  const clone: PreparedBackgroundClone = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets',
    destinationKey: '/work/projects/widgets',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'widgets' },
    inspect: { status: 'ready', fullPath: '/work/projects/widgets' },
    execute,
  }
  return clone
}

const FAILED: RepositoryCloneResult = { ok: false, code: 'network', message: 'Network down.' }

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
}

describe('repository clone tracker races', () => {
  it('starts one clone when a retry is clicked twice while the folder is inspected', async () => {
    const reinspect = deferred<{ status: 'ready'; fullPath: string }>()
    const execute = vi
      .fn<PreparedBackgroundClone['execute']>()
      .mockResolvedValueOnce(FAILED)
      .mockReturnValue(new Promise(() => undefined))
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone: () => false,
      registerProject: async (path) => path,
      reinspectDestination: () => reinspect.promise,
    })
    await tracker.start(prepared(execute))
    await settle()
    expect(tracker.listActive()[0]?.phase).toBe('failed')

    const first = tracker.retry('clone-1')
    const second = tracker.retry('clone-1')
    reinspect.resolve({ status: 'ready', fullPath: '/work/projects/widgets' })

    await expect(first).resolves.toMatchObject({ ok: true })
    await expect(second).resolves.toMatchObject({ ok: false, code: 'folder-exists' })
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('does not remember a cancel for a clone that is not running', async () => {
    const cancelClone = vi.fn(() => false)
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone,
      registerProject: async (path) => path,
    })

    expect(tracker.cancel('never-started')).toBe(false)
    await tracker.start(prepared(async () => FAILED))
    await settle()
    expect(tracker.cancel('clone-1')).toBe(false)
    expect(cancelClone).not.toHaveBeenCalled()
  })

  it('passes a cancel of a running clone to the Git layer', async () => {
    const cancelClone = vi.fn(() => true)
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone,
      registerProject: async (path) => path,
    })
    await tracker.start(prepared(() => new Promise(() => undefined)))

    expect(tracker.cancel('clone-1')).toBe(true)
    expect(cancelClone).toHaveBeenCalledWith('clone-1')
  })

  it('forgets a cancel the process never consumed when the clone settles', async () => {
    const forgetCancellation = vi.fn()
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone: () => false,
      forgetCancellation,
      registerProject: async (path) => path,
    })

    await tracker.start(prepared(async () => FAILED))
    await settle()

    expect(forgetCancellation).toHaveBeenCalledWith('clone-1')
  })
})

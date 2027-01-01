import {
  CLONE_NO_LONGER_TRACKED_MESSAGE,
  type RepositoryCloneResult,
} from '@shared/types/repository-clone'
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
  it('does not leave a cancel made while the project registers to cancel the retry', async () => {
    const remembered = new Set<string>()
    const registration = deferred<string | null>()
    let attempt = 0
    const execute = vi.fn<PreparedBackgroundClone['execute']>(async (cloneId) => {
      attempt += 1
      // beginCloneOperation: a remembered cancel is consumed by the next clone of the id.
      if (remembered.delete(cloneId)) return { ok: false, code: 'cancelled', message: 'Cancelled.' }
      return { ok: true, projectPath: '/work/projects/widgets', cloned: true }
    })
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone: (id) => {
        remembered.add(id)
        return false
      },
      forgetCancellation: (id) => {
        remembered.delete(id)
      },
      registerProject: () => registration.promise,
    })
    await tracker.start(prepared(execute))
    await settle()
    expect(tracker.listActive()[0]?.phase).not.toBe('failed')

    // git is done, the project is being saved: a Cancel finds no git to stop, then saving fails.
    tracker.cancel('clone-1')
    registration.resolve(null)
    await settle()
    expect(tracker.listActive()[0]).toMatchObject({ phase: 'failed' })

    const retried = await tracker.retry('clone-1')
    await settle()

    expect(retried).toMatchObject({ ok: true })
    expect(attempt).toBe(2)
    expect(remembered.size).toBe(0)
    expect(tracker.listActive()[0]?.phase).not.toBe('cancelled')
  })

  it('answers a retry of a clone it replaced with the no-longer-tracked message', async () => {
    const tracker = createRepositoryCloneTracker({
      publishProgress: () => undefined,
      cancelClone: () => false,
      registerProject: async (path) => path,
    })

    await expect(tracker.retry('replaced-clone')).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: CLONE_NO_LONGER_TRACKED_MESSAGE,
    })
  })
})

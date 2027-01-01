import {
  type BackgroundRepositoryCloneSnapshot,
  CLONE_NO_LONGER_TRACKED_MESSAGE,
} from '@shared/types/repository-clone'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findProjectClone,
  isBackgroundCloneRunning,
  useProjectCloneStore,
} from '../project-clone-store'

const repositoryCloneMock = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { repositoryClone: repositoryCloneMock } }))

function snapshot(overrides: Partial<BackgroundRepositoryCloneSnapshot> = {}) {
  const value: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets/',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: null,
    phase: 'receiving',
    percent: 10,
    message: '',
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: null,
    startedAt: 1,
    endedAt: null,
    sequence: 1,
    ...overrides,
  }
  return value
}

describe('project clone store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectCloneStore.getState().resetForTests()
  })

  it('hydrates the clones still running after a reload from list-active', async () => {
    repositoryCloneMock.mockResolvedValue({
      clones: [snapshot(), snapshot({ cloneId: 'clone-2', startedAt: 5 })],
    })

    await useProjectCloneStore.getState().hydrate()

    expect(repositoryCloneMock).toHaveBeenCalledWith({ action: 'list-active' })
    expect(useProjectCloneStore.getState().hydrated).toBe(true)
    expect(useProjectCloneStore.getState().clones.map((clone) => clone.cloneId)).toEqual([
      'clone-2',
      'clone-1',
    ])
  })

  it('marks itself hydrated when the Host cannot answer', async () => {
    repositoryCloneMock.mockRejectedValue(new Error('offline'))

    await useProjectCloneStore.getState().hydrate()

    expect(useProjectCloneStore.getState().hydrated).toBe(true)
    expect(useProjectCloneStore.getState().clones).toEqual([])
  })

  it('ignores a progress snapshot older than the one it holds', () => {
    const store = useProjectCloneStore.getState()
    store.applyProgress({
      operationId: 'clone-1',
      phase: 'done',
      percent: 100,
      message: '',
      snapshot: snapshot({ phase: 'done', sequence: 5, projectPath: '/work/projects/widgets' }),
    })
    store.applyProgress({
      operationId: 'clone-1',
      phase: 'receiving',
      percent: 40,
      message: '',
      snapshot: snapshot({ sequence: 3 }),
    })

    expect(useProjectCloneStore.getState().clones[0]?.phase).toBe('done')
  })

  it('retries through the Host and keeps the returned snapshot', async () => {
    repositoryCloneMock.mockResolvedValue({
      ok: true,
      snapshot: snapshot({ phase: 'starting', sequence: 9 }),
    })

    const result = await useProjectCloneStore.getState().retryClone('clone-1')

    expect(repositoryCloneMock).toHaveBeenCalledWith({ action: 'retry', cloneId: 'clone-1' })
    expect(result.ok).toBe(true)
    expect(useProjectCloneStore.getState().clones[0]?.phase).toBe('starting')
  })

  it('dismisses locally first, then tells the Host', async () => {
    useProjectCloneStore.getState().upsertSnapshot(snapshot({ phase: 'failed' }))
    repositoryCloneMock.mockResolvedValue({ dismissed: true })

    await useProjectCloneStore.getState().dismissClone('clone-1')

    expect(useProjectCloneStore.getState().clones).toEqual([])
    expect(repositoryCloneMock).toHaveBeenCalledWith({ action: 'dismiss', cloneId: 'clone-1' })
  })

  it('finds a clone by its destination or registered project path, ignoring a trailing slash', () => {
    const clones = [snapshot({ projectPath: '/registered/widgets' })]

    expect(findProjectClone(clones, '/work/projects/widgets')?.cloneId).toBe('clone-1')
    expect(findProjectClone(clones, '/registered/widgets/')?.cloneId).toBe('clone-1')
    expect(findProjectClone(clones, '/elsewhere')).toBeNull()
    expect(findProjectClone(clones, null)).toBeNull()
  })

  it('treats only the terminal phases as not running', () => {
    expect(isBackgroundCloneRunning('receiving')).toBe(true)
    expect(isBackgroundCloneRunning('done')).toBe(false)
    expect(isBackgroundCloneRunning('failed')).toBe(false)
    expect(isBackgroundCloneRunning('cancelled')).toBe(false)
  })
  it('drops the banner of a clone the Host no longer tracks when Try again says so', async () => {
    const store = useProjectCloneStore.getState()
    store.upsertSnapshot(snapshot({ cloneId: 'stale', phase: 'failed', error: 'Network down.' }))
    store.upsertSnapshot(snapshot({ cloneId: 'other', startedAt: 9 }))
    repositoryCloneMock.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: CLONE_NO_LONGER_TRACKED_MESSAGE,
    })

    const result = await store.retryClone('stale')

    expect(result).toMatchObject({ ok: false, message: CLONE_NO_LONGER_TRACKED_MESSAGE })
    expect(useProjectCloneStore.getState().clones.map((clone) => clone.cloneId)).toEqual(['other'])
  })

  it('keeps the banner when a retry fails for another reason', async () => {
    const store = useProjectCloneStore.getState()
    store.upsertSnapshot(snapshot({ phase: 'failed', error: 'Network down.' }))
    repositoryCloneMock.mockResolvedValue({
      ok: false,
      code: 'folder-exists',
      message: 'A folder already exists.',
    })

    await store.retryClone('clone-1')

    expect(useProjectCloneStore.getState().clones).toHaveLength(1)
  })
})

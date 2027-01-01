import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  repositoryClone: vi.fn(),
  onSessionHostEvent: vi.fn(() => () => undefined),
  onSessionHostResyncRequired: vi.fn(),
  loadSettings: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    repositoryClone: mocks.repositoryClone,
    onSessionHostEvent: mocks.onSessionHostEvent,
    onSessionHostResyncRequired: mocks.onSessionHostResyncRequired,
  },
}))
vi.mock('@/features/settings/state', () => ({
  usePreferencesStore: { getState: () => ({ loadSettings: mocks.loadSettings }) },
}))
vi.mock('@/features/git/state', () => ({ useGitStore: { getState: () => ({}) } }))
vi.mock('@/features/chat/state', () => ({ useChatStore: { getState: () => ({}) } }))

const { useProjectCloneSync } = await import('../use-project-clone-sync')
const { findProjectClone, isBackgroundCloneRunning, useProjectCloneStore } =
  await import('../../state/project-clone-store')

function snapshot(overrides: Partial<BackgroundRepositoryCloneSnapshot> = {}) {
  const value: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: null,
    phase: 'receiving',
    percent: 40,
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

/** Whether the composer of `/work/projects/widgets` waits: the send gate's own question. */
function composerWaits() {
  const clone = findProjectClone(useProjectCloneStore.getState().clones, '/work/projects/widgets')
  return clone !== null && isBackgroundCloneRunning(clone.phase)
}

function mountWithResyncListener() {
  const listeners: (() => void)[] = []
  mocks.onSessionHostResyncRequired.mockImplementation((listener: () => void) => {
    listeners.push(listener)
    return () => undefined
  })
  const rendered = renderHook(() => useProjectCloneSync())
  return {
    rendered,
    resync: () => {
      for (const listener of listeners) listener()
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useProjectCloneStore.getState().resetForTests()
})

describe('useProjectCloneSync resync', () => {
  it('unblocks the composer when the done event was missed and the Host forgot the clone', async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [snapshot()] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(composerWaits()).toBe(true))

    // The Host finished the clone, published `done` (missed here) and dropped it after 30 s.
    mocks.repositoryClone.mockResolvedValue({ clones: [] })
    resync()

    await waitFor(() => expect(composerWaits()).toBe(false))
    expect(useProjectCloneStore.getState().clones).toEqual([])
    await waitFor(() => expect(mocks.loadSettings).toHaveBeenCalled())
  })

  it("replaces a running entry with the Host's newer snapshot", async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [snapshot()] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(composerWaits()).toBe(true))

    mocks.repositoryClone.mockResolvedValue({
      clones: [
        snapshot({ phase: 'failed', error: 'Network down.', errorCode: 'network', sequence: 4 }),
      ],
    })
    resync()

    await waitFor(() => expect(useProjectCloneStore.getState().clones[0]?.phase).toBe('failed'))
    expect(mocks.loadSettings).not.toHaveBeenCalled()
  })

  it('keeps a clone started while the list request was in flight', async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(useProjectCloneStore.getState().hydrated).toBe(true))

    mocks.repositoryClone.mockImplementation(async () => {
      useProjectCloneStore.getState().upsertSnapshot(snapshot())
      return { clones: [] }
    })
    resync()
    await waitFor(() => expect(mocks.repositoryClone).toHaveBeenCalledTimes(2))
    await Promise.resolve()

    expect(composerWaits()).toBe(true)
  })

  it('stops listening for a resync when it unmounts', () => {
    const unsubscribe = vi.fn()
    mocks.repositoryClone.mockResolvedValue({ clones: [] })
    mocks.onSessionHostResyncRequired.mockReturnValue(unsubscribe)

    renderHook(() => useProjectCloneSync()).unmount()

    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})

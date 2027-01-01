import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  repositoryClone: vi.fn(),
  onSessionHostEvent: vi.fn(() => () => undefined),
  onSessionHostResyncRequired: vi.fn(),
  loadSettings: vi.fn(async () => undefined),
  setProjectPath: vi.fn(async () => undefined),
  refreshStatus: vi.fn(async () => undefined),
  refreshBranches: vi.fn(async () => undefined),
  startDraftSession: vi.fn(),
  recentProjects: { value: new Array<string>() },
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    repositoryClone: mocks.repositoryClone,
    onSessionHostEvent: mocks.onSessionHostEvent,
    onSessionHostResyncRequired: mocks.onSessionHostResyncRequired,
  },
}))
vi.mock('@/features/settings/state', () => ({
  usePreferencesStore: {
    getState: () => ({
      loadSettings: mocks.loadSettings,
      setProjectPath: mocks.setProjectPath,
      settings: {
        projectPath: '/work/projects/previous',
        recentProjects: mocks.recentProjects.value,
      },
    }),
  },
}))
vi.mock('@/features/git/state', () => ({
  useGitStore: {
    getState: () => ({
      refreshStatus: mocks.refreshStatus,
      refreshBranches: mocks.refreshBranches,
    }),
  },
}))
vi.mock('@/features/chat/state', () => ({
  useChatStore: {
    getState: () => ({
      activeSessionId: null,
      draftSession: { projectPath: '/work/projects/widgets' },
      startDraftSession: mocks.startDraftSession,
    }),
  },
}))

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
  mocks.recentProjects.value = []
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

  it('releases the draft of a dropped clone whose folder did not become a project', async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [snapshot()] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(composerWaits()).toBe(true))

    mocks.repositoryClone.mockResolvedValue({ clones: [] })
    resync()

    await waitFor(() =>
      expect(mocks.startDraftSession).toHaveBeenCalledWith('/work/projects/previous'),
    )
    expect(mocks.loadSettings).toHaveBeenCalled()
  })

  it('keeps the draft of a dropped clone whose folder is now a project', async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [snapshot()] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(composerWaits()).toBe(true))

    mocks.recentProjects.value = ['/work/projects/widgets']
    mocks.repositoryClone.mockResolvedValue({ clones: [] })
    resync()

    await waitFor(() => expect(mocks.loadSettings).toHaveBeenCalled())
    await waitFor(() => expect(composerWaits()).toBe(false))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.startDraftSession).not.toHaveBeenCalled()
  })

  it('finishes a clone the Host now lists as done: Settings, the draft and Git are refreshed', async () => {
    mocks.repositoryClone.mockResolvedValue({ clones: [snapshot()] })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(composerWaits()).toBe(true))

    // The done event was missed; the Host still lists the clone, now done and registered.
    mocks.repositoryClone.mockResolvedValue({
      clones: [
        snapshot({
          phase: 'done',
          percent: 100,
          projectPath: '/work/projects/widgets',
          sequence: 5,
        }),
      ],
    })
    resync()

    await waitFor(() => expect(mocks.loadSettings).toHaveBeenCalled())
    await waitFor(() =>
      expect(mocks.startDraftSession).toHaveBeenCalledWith('/work/projects/widgets'),
    )
    expect(mocks.setProjectPath).toHaveBeenCalledWith('/work/projects/widgets')
    expect(mocks.refreshStatus).toHaveBeenCalledWith('/work/projects/widgets')
    expect(mocks.refreshBranches).toHaveBeenCalledWith('/work/projects/widgets')
    expect(composerWaits()).toBe(false)
  })

  it('does not finish a done clone twice when it was already done in this window', async () => {
    mocks.repositoryClone.mockResolvedValue({
      clones: [snapshot({ phase: 'done', projectPath: '/work/projects/widgets' })],
    })
    const { resync } = mountWithResyncListener()
    await waitFor(() => expect(useProjectCloneStore.getState().clones).toHaveLength(1))

    resync()
    await waitFor(() => expect(mocks.repositoryClone).toHaveBeenCalledTimes(2))
    await Promise.resolve()

    expect(mocks.loadSettings).not.toHaveBeenCalled()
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

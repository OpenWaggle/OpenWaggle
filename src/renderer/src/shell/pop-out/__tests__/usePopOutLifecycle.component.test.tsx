import { SessionId } from '@shared/types/brand'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePopOutLifecycle } from '../usePopOutLifecycle'

const harness = vi.hoisted(() => ({
  git: {
    workingPath: '/repo/worktree',
    repositoryPath: '/repo',
    refreshStatus: vi.fn(async (_path: string | null) => undefined),
    refreshBranches: vi.fn(async (_path: string | null) => undefined),
  },
  useGitRefresh: vi.fn(),
  usePopOutDesktopNotifications: vi.fn(),
  usePopOutRightPanel: vi.fn(),
  usePopOutShortcuts: vi.fn(),
  useSessionResourceInvalidation: vi.fn(),
  useSessionHiveInvalidation: vi.fn(),
  useSessionHostRefresh: vi.fn(),
  useBackgroundRunMonitor: vi.fn(),
  useSessionStatusMonitor: vi.fn(),
  installPopOutStoreGuard: vi.fn(() => () => {}),
}))

vi.mock('@/features/git/hooks', () => ({
  useGit: () => harness.git,
  useGitRefresh: harness.useGitRefresh,
}))
vi.mock('@/features/desktop-notifications/hooks', () => ({
  usePopOutDesktopNotifications: harness.usePopOutDesktopNotifications,
}))
vi.mock('../usePopOutRightPanel', () => ({ usePopOutRightPanel: harness.usePopOutRightPanel }))
vi.mock('../usePopOutShortcuts', () => ({ usePopOutShortcuts: harness.usePopOutShortcuts }))
vi.mock('@/features/session-summary', () => ({
  useSessionResourceInvalidation: harness.useSessionResourceInvalidation,
  useSessionHiveInvalidation: harness.useSessionHiveInvalidation,
}))
vi.mock('../../useSessionHostRefresh', () => ({
  useSessionHostRefresh: harness.useSessionHostRefresh,
}))
vi.mock('@/features/session-pop-out/lib', () => ({
  installPopOutStoreGuard: harness.installPopOutStoreGuard,
}))
vi.mock('@/features/chat/hooks', () => ({
  useBackgroundRunMonitor: harness.useBackgroundRunMonitor,
  useChat: () => ({
    activeSessionId: null,
    loadSessions: vi.fn(async () => undefined),
    refreshSession: vi.fn(async () => undefined),
    updateSessionTitle: vi.fn(),
  }),
}))
vi.mock('@/features/sessions/hooks', () => ({
  useSessionStatusMonitor: harness.useSessionStatusMonitor,
  useSessions: () => ({
    loadSessions: vi.fn(async () => undefined),
    refreshCatalogSessions: vi.fn(async () => undefined),
    refreshSessionTree: vi.fn(async () => undefined),
  }),
}))
vi.mock('@/features/settings', () => ({
  useSyntaxThemeCatalogStore: (select: (state: { load: () => Promise<void> }) => unknown) =>
    select({ load: async () => undefined }),
}))

const SESSION = SessionId('22222222-2222-4222-8222-222222222222')

describe('what a Session pop-out mounts', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reads the Git status and branches, and refreshes them as Runs settle', () => {
    renderHook(() => usePopOutLifecycle(SESSION))

    expect(harness.git.refreshStatus).toHaveBeenCalledWith('/repo/worktree')
    expect(harness.git.refreshBranches).toHaveBeenCalledWith('/repo')
    expect(harness.useGitRefresh).toHaveBeenCalledWith({
      workingPath: '/repo/worktree',
      repositoryPath: '/repo',
      refreshGitStatus: harness.git.refreshStatus,
      refreshGitBranches: harness.git.refreshBranches,
    })
  })

  it('mounts the notifications, the Host invalidations, its right panel controller, its shortcuts and the store guard', () => {
    renderHook(() => usePopOutLifecycle(SESSION))

    expect(harness.installPopOutStoreGuard).toHaveBeenCalledWith(SESSION)
    expect(harness.usePopOutDesktopNotifications).toHaveBeenCalled()
    expect(harness.useSessionResourceInvalidation).toHaveBeenCalled()
    expect(harness.useSessionHiveInvalidation).toHaveBeenCalled()
    expect(harness.usePopOutRightPanel).toHaveBeenCalledWith(SESSION)
    expect(harness.usePopOutShortcuts).toHaveBeenCalledWith(SESSION)
    expect(harness.useSessionHostRefresh).toHaveBeenCalled()
    expect(harness.useBackgroundRunMonitor).toHaveBeenCalled()
    expect(harness.useSessionStatusMonitor).toHaveBeenCalled()
  })
})

import { RepositoryPath } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerActionStore } from '@/features/composer/state/composer-action-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import type { SessionContextRowState } from '@/features/git'
import { useGitStore } from '@/features/git/state'
import { usePreferencesStore } from '@/features/settings/state'
import { RunTargetPicker } from '../RunTargetPicker'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue(null),
    checkoutGitBranch: vi.fn().mockResolvedValue({ ok: true, message: 'Checked out' }),
  },
}))

function stripState(overrides: Partial<SessionContextRowState> = {}) {
  return {
    visible: true,
    editable: true,
    workspaceKind: 'worktree',
    baseRef: 'main',
    worktreePath: null,
    recreateWorktree: vi.fn(async () => true),
    switchToLocalMode: vi.fn(),
    startFromOrigin: true,
    customBranch: null,
    branchNames: ['main', 'develop'],
    branchStatus: 'ready',
    changeRequests: [],
    sendPlan: { kind: 'create-worktree', baseRef: 'main' },
    setWorkspaceKind: vi.fn(),
    setBaseRef: vi.fn(),
    setStartFromOrigin: vi.fn(),
    setCustomBranch: vi.fn(),
    loadChangeRequests: vi.fn(async () => {}),
    checkoutChangeRequest: vi.fn(async () => true),
    ...overrides,
  } satisfies SessionContextRowState
}

describe('RunTargetPicker Phase 4 combobox, origin deduping, custom branch, and PR paste', () => {
  beforeEach(() => {
    useComposerStore.setState({ ...useComposerStore.getInitialState(), branchMenuOpen: true })
    useComposerActionStore.setState(useComposerActionStore.getInitialState())
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: { ...DEFAULT_SETTINGS, projectPath: '/test/project' },
      isLoaded: true,
    })
    useGitStore.setState({
      ...useGitStore.getInitialState(),
      branchesRepositoryPath: RepositoryPath('/test/project'),
      branches: {
        currentBranch: 'main',
        branches: [
          {
            name: 'main',
            localName: 'main',
            fullName: 'refs/heads/main',
            isCurrent: true,
            isDefault: true,
            isRemote: false,
            upstream: 'origin/main',
            ahead: 0,
            behind: 0,
          },
          {
            name: 'develop',
            localName: 'develop',
            fullName: 'refs/heads/develop',
            isCurrent: false,
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
          {
            name: 'origin/main',
            localName: 'main',
            fullName: 'refs/remotes/origin/main',
            isCurrent: false,
            isRemote: true,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
          {
            name: 'origin/release',
            localName: 'release',
            fullName: 'refs/remotes/origin/release',
            isCurrent: false,
            isRemote: true,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
        ],
      },
    })
  })

  it('supports keyboard combobox navigation with ArrowDown, ArrowUp, Enter, and Escape', () => {
    const setBaseRef = vi.fn()
    render(<RunTargetPicker strip={stripState({ setBaseRef })} />)
    const combobox = screen.getByRole('combobox', { name: 'Search branches' })

    fireEvent.keyDown(combobox, { key: 'ArrowDown' })
    fireEvent.keyDown(combobox, { key: 'ArrowDown' })
    expect(combobox.getAttribute('aria-activedescendant')).toBeTruthy()
    fireEvent.keyDown(combobox, { key: 'Enter' })

    expect(setBaseRef).toHaveBeenCalledWith('develop')
    expect(useComposerStore.getState().branchMenuOpen).toBe(false)
  })

  it('reveals duplicate origin/ branches once the query contains a slash', () => {
    render(<RunTargetPicker strip={stripState()} />)
    expect(screen.queryByRole('option', { name: /^origin\/main/ })).toBeNull()
    expect(screen.getByRole('option', { name: /^origin\/release/ })).toBeInTheDocument()

    fireEvent.change(screen.getByRole('combobox', { name: 'Search branches' }), {
      target: { value: 'origin/' },
    })
    expect(screen.getByRole('option', { name: /^origin\/main/ })).toBeInTheDocument()
  })

  it('offers using an unused valid branch query as the new worktree branch, only in worktree mode', () => {
    const setCustomBranch = vi.fn()
    const { rerender } = render(<RunTargetPicker strip={stripState({ setCustomBranch })} />)
    const combobox = screen.getByRole('combobox', { name: 'Search branches' })

    fireEvent.change(combobox, { target: { value: 'feat/fast-checkout' } })
    const option = screen.getByRole('option', {
      name: 'Use "feat/fast-checkout" as new worktree branch',
    })
    fireEvent.click(option)
    expect(setCustomBranch).toHaveBeenCalledWith('feat/fast-checkout')

    // Local mode never exposes branch creation (ADR 0017).
    useComposerStore.setState({ branchMenuOpen: true })
    useComposerActionStore.setState({ branchQuery: 'feat/fast-checkout' })
    rerender(<RunTargetPicker strip={stripState({ workspaceKind: 'local', setCustomBranch })} />)
    expect(screen.queryByRole('option', { name: /new worktree branch/i })).not.toBeInTheDocument()
  })

  it('offers fetching a pasted PR number or PR URL as worktree base in worktree mode', async () => {
    const checkoutChangeRequest = vi.fn(async () => true)
    render(<RunTargetPicker strip={stripState({ checkoutChangeRequest })} />)
    const combobox = screen.getByRole('combobox', { name: 'Search branches' })

    fireEvent.change(combobox, {
      target: { value: 'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/42' },
    })
    fireEvent.click(screen.getByRole('option', { name: 'Fetch PR #42 as worktree base' }))

    await waitFor(() => {
      expect(checkoutChangeRequest).toHaveBeenCalledWith(
        'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/42',
      )
    })
  })
})

import { RepositoryPath } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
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
    startFromOrigin: false,
    branchNames: ['main', 'develop'],
    branchStatus: 'ready',
    changeRequests: [],
    sendPlan: { kind: 'create-worktree', baseRef: 'main' },
    setWorkspaceKind: vi.fn(),
    setBaseRef: vi.fn(),
    setStartFromOrigin: vi.fn(),
    loadChangeRequests: vi.fn(async () => {}),
    checkoutChangeRequest: vi.fn(async () => true),
    ...overrides,
  } satisfies SessionContextRowState
}

describe('RunTargetPicker worktree naming & reuse', () => {
  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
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
            fullName: 'main',
            isCurrent: true,
            isDefault: true,
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
        ],
      },
    })
  })

  it('commits the custom branch name on blur or Enter rather than per keystroke and clears on click', () => {
    const setCustomBranch = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ customBranch: 'feat/custom', setCustomBranch })} />)
    const input = screen.getByRole('textbox', { name: 'New worktree branch name' })
    expect(input).toHaveValue('feat/custom')
    fireEvent.change(input, { target: { value: 'feat/renamed' } })
    expect(setCustomBranch).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(setCustomBranch).toHaveBeenCalledWith('feat/renamed')
    fireEvent.click(screen.getByRole('button', { name: 'Clear custom branch name' }))
    expect(setCustomBranch).toHaveBeenCalledWith(null)
  })

  it('locks the trigger read-only and shows the reusable worktree branch without altering baseRef', () => {
    render(
      <RunTargetPicker
        strip={stripState({
          baseRef: 'main',
          existingWorkspaceId: 'ws-existing',
          existingWorktreePath: '/wt/existing',
          reusableWorktrees: [
            {
              workspaceId: 'ws-existing',
              path: '/wt/existing',
              branch: 'ow/existing-branch',
              lastUsedAt: 100,
            },
          ],
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: /Run target/ })).not.toBeInTheDocument()
    expect(screen.getByText('ow/existing-branch')).toBeInTheDocument()
  })

  it('rejects invalid Git branch names inline without committing them', () => {
    const setCustomBranch = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ setCustomBranch })} />)
    const input = screen.getByRole('textbox', { name: 'New worktree branch name' })
    fireEvent.change(input, { target: { value: 'bad branch..name' } })
    expect(screen.getByText('Enter a valid Git branch name.')).toBeInTheDocument()
    fireEvent.blur(input)
    expect(setCustomBranch).not.toHaveBeenCalled()
  })
})

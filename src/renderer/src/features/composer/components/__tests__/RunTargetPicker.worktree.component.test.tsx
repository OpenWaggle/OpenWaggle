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

  it('edits and clears the optional custom branch name in new-worktree mode', () => {
    const setCustomBranch = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ customBranch: 'feat/custom', setCustomBranch })} />)
    const input = screen.getByRole('textbox', { name: 'New worktree branch name' })
    expect(input).toHaveValue('feat/custom')
    fireEvent.change(input, { target: { value: 'feat/renamed' } })
    expect(setCustomBranch).toHaveBeenCalledWith('feat/renamed')
    fireEvent.click(screen.getByRole('button', { name: 'Clear custom branch name' }))
    expect(setCustomBranch).toHaveBeenCalledWith(null)
  })

  it('locks the trigger read-only when reusing an existing managed worktree', () => {
    render(
      <RunTargetPicker
        strip={stripState({
          baseRef: 'ow/existing-branch',
          existingWorkspaceId: 'ws-existing',
          existingWorktreePath: '/wt/existing',
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: /Run target/ })).not.toBeInTheDocument()
    expect(screen.getByText('ow/existing-branch')).toBeInTheDocument()
  })
})

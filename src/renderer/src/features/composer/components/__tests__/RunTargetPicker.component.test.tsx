import { RepositoryPath } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerActionStore } from '@/features/composer/state/composer-action-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import type { SessionContextRowState } from '@/features/git'
import { useSessionContextRow } from '@/features/git'
import { useGitStore } from '@/features/git/state'
import { usePreferencesStore } from '@/features/settings/state'
import { RunTargetPicker } from '../RunTargetPicker'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue(null),
    listGitWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
    onGitWorkingTreeChanged: vi.fn(() => () => {}),
    checkoutGitBranch: vi.fn().mockResolvedValue({ ok: true, message: 'Checked out' }),
  },
}))

function stripState(overrides: Partial<SessionContextRowState> = {}) {
  const state: SessionContextRowState = {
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
  }
  return state
}

function ProjectAwareRunTargetPicker() {
  const strip = useSessionContextRow({
    sessionId: null,
    projectPath: '/test/project',
    isFirstMessage: true,
    session: null,
    defaultWorkspaceKind: 'local',
  })
  return <RunTargetPicker strip={strip} />
}

describe('RunTargetPicker', () => {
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
      statusByWorkingPath: {
        '/test/project': {
          status: {
            branch: 'main',
            additions: 0,
            deletions: 0,
            filesChanged: 0,
            changedFiles: [],
            clean: true,
            ahead: 0,
            behind: 0,
          },
          isLoading: false,
          error: null,
        },
      },
      branchesRepositoryPath: RepositoryPath('/test/project'),
      branches: {
        currentBranch: 'main',
        branches: [
          {
            name: 'main',
            localName: 'main',
            fullName: 'main',
            isCurrent: true,
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
          {
            name: 'develop',
            localName: 'develop',
            fullName: 'develop',
            isCurrent: false,
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
          {
            name: 'origin/main',
            localName: 'main',
            fullName: 'origin/main',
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

  it('renders nothing when no project path', () => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: null } })
    const { container } = render(<RunTargetPicker strip={stripState()} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows the checked-out branch as the run target in local mode', () => {
    render(<RunTargetPicker strip={stripState({ workspaceKind: 'local' })} />)
    expect(screen.getByRole('button', { name: 'Run target: main' })).toBeInTheDocument()
  })

  it('uses the matching branch snapshot while working-tree status is unavailable', () => {
    useGitStore.setState({ statusByWorkingPath: {} })

    render(<RunTargetPicker strip={stripState({ workspaceKind: 'local' })} />)

    expect(screen.getByRole('button', { name: 'Run target: main' })).toBeInTheDocument()
  })

  it('shows the base ref as "From <branch>" in worktree mode when startFromOrigin is off', () => {
    render(<RunTargetPicker strip={stripState({ baseRef: 'develop', startFromOrigin: false })} />)
    expect(screen.getByRole('button', { name: 'Run target: From develop' })).toBeInTheDocument()
  })

  it('shows "From <branch> (remote)" when startFromOrigin is on for a local base ref', () => {
    render(<RunTargetPicker strip={stripState({ baseRef: 'main', startFromOrigin: true })} />)
    expect(
      screen.getByRole('button', { name: 'Run target: From main (remote)' }),
    ).toBeInTheDocument()
  })

  it('omits "(remote)" when the selected base ref already names a remote branch', () => {
    render(
      <RunTargetPicker strip={stripState({ baseRef: 'origin/main', startFromOrigin: true })} />,
    )
    expect(screen.getByRole('button', { name: 'Run target: From origin/main' })).toBeInTheDocument()
  })

  it('renders the Start from remote switch in new-worktree mode and toggles it', () => {
    const setStartFromOrigin = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ startFromOrigin: true, setStartFromOrigin })} />)
    const toggle = screen.getByRole('switch', { name: 'Start from remote' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    expect(setStartFromOrigin).toHaveBeenCalledWith(false)
  })

  it('hides the Start from remote switch in local mode', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ workspaceKind: 'local' })} />)
    expect(screen.queryByRole('switch', { name: 'Start from remote' })).not.toBeInTheDocument()
  })

  it('flags a missing base ref on the trigger', () => {
    render(<RunTargetPicker strip={stripState({ baseRef: null })} />)
    expect(screen.getByRole('button', { name: 'Run target: Select a branch' })).toHaveClass(
      'text-error-text',
    )
  })

  it('opens the menu on click and offers ref search', () => {
    render(<RunTargetPicker strip={stripState()} />)
    fireEvent.click(screen.getByRole('button', { name: /Run target/ }))
    expect(useComposerStore.getState().branchMenuOpen).toBe(true)
    expect(screen.getByPlaceholderText('Search branches')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('mb-3')
  })

  it('lists local and remote refs', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState()} />)
    expect(screen.getByText('Local')).toBeInTheDocument()
    expect(screen.getByText('Remote')).toBeInTheDocument()
    expect(screen.getByText('develop')).toBeInTheDocument()
    expect(screen.getByText('origin/main')).toBeInTheDocument()
  })

  it('does not show branches loaded for another project', () => {
    useGitStore.setState({ branchesRepositoryPath: RepositoryPath('/another/project') })
    useComposerStore.setState({ branchMenuOpen: true })

    render(<RunTargetPicker strip={stripState()} />)

    expect(screen.getByText('No branches found.')).toBeInTheDocument()
    expect(screen.queryByText('develop')).not.toBeInTheDocument()
  })

  it('keeps an open picker mounted during same-project branch revalidation', () => {
    render(<ProjectAwareRunTargetPicker />)
    fireEvent.click(screen.getByRole('button', { name: /Run target/ }))
    const search = screen.getByPlaceholderText('Search branches')
    search.focus()

    act(() => useGitStore.setState({ isLoadingBranches: true }))

    expect(screen.getByRole('dialog', { name: 'Choose a run target' })).toBeInTheDocument()
    expect(search).toHaveFocus()
  })

  it('filters refs by search query', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    useComposerActionStore.setState({ branchQuery: 'dev' })
    render(<RunTargetPicker strip={stripState()} />)
    expect(screen.getByText('develop')).toBeInTheDocument()
    expect(screen.queryByText('origin/main')).toBeNull()
  })

  it('shows an empty state when the filter matches nothing', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    useComposerActionStore.setState({ branchQuery: 'nonexistent' })
    render(<RunTargetPicker strip={stripState()} />)
    expect(screen.getByText('No branches found.')).toBeInTheDocument()
  })

  it('starts with an unfiltered branch list whenever the picker reopens', () => {
    render(<RunTargetPicker strip={stripState()} />)
    const trigger = screen.getByRole('button', { name: /Run target/ })

    fireEvent.click(trigger)
    fireEvent.change(screen.getByPlaceholderText('Search branches'), {
      target: { value: 'dev' },
    })
    expect(screen.queryByText('origin/main')).toBeNull()

    fireEvent.click(trigger)
    fireEvent.click(trigger)

    expect(screen.getByText('origin/main')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search branches')).toHaveValue('')
  })

  // The whole point of merging the two controls: in worktree mode the highlighted
  // ref is the base to branch from, which is usually NOT the checked-out branch.
  it('marks the base ref as selected in worktree mode, not the checked-out branch', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ baseRef: 'develop' })} />)
    expect(screen.getByRole('button', { name: /^develop/ })).toHaveAttribute('aria-current', 'true')
    // Absent rather than "false", so screen readers do not announce every other row.
    expect(screen.getByRole('button', { name: /^main/ })).not.toHaveAttribute('aria-current')
  })

  it('sets the base ref instead of checking out when creating a worktree', () => {
    const setBaseRef = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    useComposerActionStore.setState({ branchQuery: 'dev' })
    render(<RunTargetPicker strip={stripState({ setBaseRef })} />)
    fireEvent.click(screen.getByRole('button', { name: /^develop/ }))
    expect(setBaseRef).toHaveBeenCalledWith('develop')
    expect(useComposerStore.getState().branchMenuOpen).toBe(false)
    expect(useComposerActionStore.getState().branchQuery).toBe('')
  })

  // Guards the mode branch in selectRef: without this, removing the worktree early
  // return would silently turn every base-ref pick into a checkout with no test failing.
  it('checks the ref out instead of setting a base ref when running in place', async () => {
    const setBaseRef = vi.fn()
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState({ workspaceKind: 'local', setBaseRef })} />)

    fireEvent.click(screen.getByRole('button', { name: /^develop/ }))

    const { api } = await import('@/shared/lib/ipc')
    expect(api.checkoutGitBranch).toHaveBeenCalledWith('/test/project', { name: 'develop' })
    expect(setBaseRef).not.toHaveBeenCalled()
  })

  it('only searches and selects existing refs alongside Start from remote in worktree mode', () => {
    useComposerStore.setState({ branchMenuOpen: true })
    render(<RunTargetPicker strip={stripState()} />)

    expect(screen.getByPlaceholderText('Search branches')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^develop/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New branch…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy branch name' })).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Start from remote' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /checkout change request/i }),
    ).not.toBeInTheDocument()
  })

  /**
   * Once a worktree exists the run target is the branch checked out INSIDE it, not the
   * ref it was forked from. Status is keyed to the session's working path, so
   * currentBranch already reports that branch.
   */
  it('shows the worktree branch once the worktree exists, not the base ref', () => {
    useGitStore.setState({
      ...useGitStore.getInitialState(),
      statusByWorkingPath: {
        '/wt/session-1': {
          status: {
            branch: 'ow/session-abc',
            additions: 0,
            deletions: 0,
            filesChanged: 0,
            changedFiles: [],
            clean: true,
            ahead: 0,
            behind: 0,
          },
          isLoading: false,
          error: null,
        },
      },
    })

    render(
      <RunTargetPicker strip={stripState({ baseRef: 'main', worktreePath: '/wt/session-1' })} />,
    )

    expect(screen.getByRole('button', { name: 'Run target: ow/session-abc' })).toBeInTheDocument()
  })
})

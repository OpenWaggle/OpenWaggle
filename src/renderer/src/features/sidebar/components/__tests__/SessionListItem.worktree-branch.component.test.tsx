import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { useSessionStatusStore } from '@/features/sessions/state'
import { useTerminalActivityStore } from '@/features/terminal'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import {
  PROJECT,
  qaOne,
  renderRow,
  session,
  status,
  WORKTREE,
} from './SessionListItem.two-line.test-utils'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
  },
}))

// Issue #796: after "Work on this" on a fork PR, a pending worktree Session row showed the
// project checkout's branch instead of the named branch the agent commits to.
describe('SessionListItem pending worktree branch', () => {
  beforeEach(() => {
    useGitStore.setState({ statusByWorkingPath: {} })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useTerminalActivityStore.getState().reset()
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoFoldQuietIdle: false },
    })
  })

  it('shows the named worktree branch on a pending fork PR session instead of the project branch', () => {
    useGitStore.setState({
      statusByWorkingPath: {
        [PROJECT]: {
          status: status({ branch: 'main', ahead: 2 }),
          isLoading: false,
          error: null,
        },
      },
    })

    renderRow(
      session({
        workspaceKind: 'worktree',
        worktreePath: null,
        worktreeBranch: 'pr-8-patch',
      }),
    )

    const branchEl = qaOne('sidebar-row-branch')
    expect(branchEl?.textContent).toBe('pr-8-patch')
    expect(branchEl).toHaveAttribute('title', 'Worktree: pr-8-patch')
    expect(screen.queryByRole('img', { name: /commits ahead/ })).not.toBeInTheDocument()
  })

  it('prefers the live checked-out branch once the worktree exists', () => {
    useGitStore.setState({
      statusByWorkingPath: {
        [WORKTREE]: {
          status: status({ branch: 'pr-8-patch-rebased' }),
          isLoading: false,
          error: null,
        },
      },
    })

    renderRow(
      session({
        workspaceKind: 'worktree',
        worktreePath: WORKTREE,
        worktreeBranch: 'pr-8-patch',
      }),
    )

    expect(qaOne('sidebar-row-branch')?.textContent).toBe('pr-8-patch-rebased')
  })
})

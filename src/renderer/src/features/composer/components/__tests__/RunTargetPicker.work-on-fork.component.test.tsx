import { RepositoryPath, SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerActionStore } from '@/features/composer/state/composer-action-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { useSessionContextRow } from '@/features/git'
import { useGitStore } from '@/features/git/state'
import { usePreferencesStore } from '@/features/settings/state'
import { RunTargetPicker } from '../RunTargetPicker'

const { mutateSessionControlMock } = vi.hoisted(() => ({
  mutateSessionControlMock: vi.fn().mockResolvedValue({
    outcome: { effect: 'session-handed-off' },
  }),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    checkSessionWorktree: vi.fn().mockResolvedValue({ exists: true }),
    mutateSessionControl: mutateSessionControlMock,
    onGitWorkingTreeChanged: vi.fn(() => () => {}),
  }),
}))

type PickerSession = Pick<
  SessionDetail,
  | 'workspaceKind'
  | 'worktreePath'
  | 'worktreeBaseRef'
  | 'worktreeBranch'
  | 'worktreeStartFromOrigin'
>

function SessionRunTargetPicker({
  sessionId,
  session,
}: {
  readonly sessionId: SessionId
  readonly session: PickerSession
}) {
  const strip = useSessionContextRow({
    sessionId,
    projectPath: '/test/project',
    isFirstMessage: true,
    session,
    defaultWorkspaceKind: 'worktree',
  })
  return <RunTargetPicker strip={strip} />
}

// Issue #796: after "Work on this" on a fork PR, the composer showed
// `refs/openwaggle/change-requests/<n>` instead of the named local branch the agent commits to.
describe('RunTargetPicker fork pull request branch', () => {
  beforeEach(() => {
    mutateSessionControlMock.mockClear()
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
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
          {
            name: 'pr-8-patch',
            localName: 'pr-8-patch',
            fullName: 'pr-8-patch',
            isCurrent: false,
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
        ],
      },
    })
  })

  it('shows the named worktree branch instead of refs/openwaggle/change-requests/<n>', () => {
    render(
      <SessionRunTargetPicker
        sessionId={SessionId('session-fork-pr-display')}
        session={{
          workspaceKind: 'worktree',
          worktreePath: null,
          worktreeBranch: 'pr-8-patch',
          worktreeBaseRef: 'refs/openwaggle/change-requests/8',
          worktreeStartFromOrigin: false,
        }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Run target: pr-8-patch' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /refs\/openwaggle\/change-requests\/8/ }),
    ).not.toBeInTheDocument()
  })

  it('replaces the pending named branch when the person explicitly picks another ref', () => {
    render(
      <SessionRunTargetPicker
        sessionId={SessionId('session-fork-pr-override')}
        session={{
          workspaceKind: 'worktree',
          worktreePath: null,
          worktreeBranch: 'pr-8-patch',
          worktreeBaseRef: 'refs/openwaggle/change-requests/8',
          worktreeStartFromOrigin: false,
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run target: pr-8-patch' }))
    expect(screen.queryByRole('switch', { name: 'Start from remote' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('New worktree branch name')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /^develop/ }))

    const updated = screen.getByRole('button', { name: 'Run target: From develop' })
    expect(updated).toBeInTheDocument()
    fireEvent.click(updated)
    expect(screen.getByRole('switch', { name: 'Start from remote' })).toBeInTheDocument()
    expect(screen.getByLabelText('New worktree branch name')).toHaveValue('')
  })

  it('keeps WorktreeTargetFooter open and hydrates customBranch when a non-PR Session echoes worktreeBranch', () => {
    const baseSession: PickerSession = {
      workspaceKind: 'worktree',
      worktreePath: null,
      worktreeBaseRef: 'main',
      worktreeStartFromOrigin: false,
    }
    const { rerender } = render(
      <SessionRunTargetPicker
        sessionId={SessionId('session-custom-branch')}
        session={baseSession}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run target: From main' }))
    const branchInput = screen.getByLabelText('New worktree branch name')
    fireEvent.change(branchInput, { target: { value: 'feat/custom-name' } })
    fireEvent.keyDown(branchInput, { key: 'Enter' })

    // Host echoes back the persisted custom branch on SessionDetail.worktreeBranch.
    rerender(
      <SessionRunTargetPicker
        sessionId={SessionId('session-custom-branch')}
        session={{ ...baseSession, worktreeBranch: 'feat/custom-name' }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Run target: From main' })).toBeInTheDocument()
    expect(screen.getByLabelText('New worktree branch name')).toHaveValue('feat/custom-name')
    expect(screen.getByRole('switch', { name: 'Start from remote' })).toBeInTheDocument()
  })

  it('hydrates customBranch and preserves it across Start from remote, base-ref change, and single clear after reload', async () => {
    render(
      <SessionRunTargetPicker
        sessionId={SessionId('session-custom-branch-reloaded')}
        session={{
          workspaceKind: 'worktree',
          worktreePath: null,
          worktreeBranch: 'feat/reloaded-name',
          worktreeBaseRef: 'main',
          worktreeStartFromOrigin: false,
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run target: From main' }))
    expect(screen.getByLabelText('New worktree branch name')).toHaveValue('feat/reloaded-name')

    fireEvent.click(screen.getByRole('switch', { name: 'Start from remote' }))
    await vi.waitFor(() => {
      expect(mutateSessionControlMock).toHaveBeenCalledTimes(1)
    })
    expect(mutateSessionControlMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        command: expect.objectContaining({
          workspace: expect.objectContaining({
            branch: 'feat/reloaded-name',
            startFromOrigin: true,
          }),
        }),
      }),
    )

    fireEvent.click(screen.getByRole('option', { name: /^develop/ }))
    await vi.waitFor(() => {
      expect(mutateSessionControlMock).toHaveBeenCalledTimes(2)
    })
    expect(mutateSessionControlMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        command: expect.objectContaining({
          workspace: expect.objectContaining({
            baseRef: 'develop',
            branch: 'feat/reloaded-name',
          }),
        }),
      }),
    )

    const updated = screen.getByRole('button', { name: 'Run target: From develop (remote)' })
    fireEvent.click(updated)
    expect(screen.getByLabelText('New worktree branch name')).toHaveValue('feat/reloaded-name')

    fireEvent.click(screen.getByRole('button', { name: 'Clear custom branch name' }))
    await vi.waitFor(() => {
      expect(mutateSessionControlMock).toHaveBeenCalledTimes(3)
    })
    fireEvent.click(updated)
    await Promise.resolve()
    expect(mutateSessionControlMock).toHaveBeenCalledTimes(3)
  })

  it('falls back to the named branch on a born worktree before Git status loads', () => {
    render(
      <SessionRunTargetPicker
        sessionId={SessionId('session-fork-pr-born')}
        session={{
          workspaceKind: 'worktree',
          worktreePath: '/repo/.worktrees/pr-8-patch',
          worktreeBranch: 'pr-8-patch',
          worktreeBaseRef: 'refs/openwaggle/change-requests/8',
          worktreeStartFromOrigin: false,
        }}
      />,
    )

    expect(screen.getByText('pr-8-patch')).toBeInTheDocument()
    expect(screen.queryByText(/refs\/openwaggle\/change-requests\/8/)).not.toBeInTheDocument()
  })
})

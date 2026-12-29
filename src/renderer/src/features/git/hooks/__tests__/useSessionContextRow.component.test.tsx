import { RepositoryPath, SessionId } from '@shared/types/brand'
import type { GitBranchListResult } from '@shared/types/git'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '../../state/git-store'
import {
  PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY,
  prepareDraftWorktreePlan,
  useWorktreePlanStore,
} from '../../state/worktree-plan-store'
import { pendingWorktreePlanWrite } from '../../state/worktree-plan-writes'
import { useSessionContextRow } from '../useSessionContextRow'

const { mutateSessionControl } = vi.hoisted(() => ({ mutateSessionControl: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ mutateSessionControl }),
}))

const MAIN_BRANCH_RESULT: GitBranchListResult = {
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
  ],
}

describe('useSessionContextRow project-first setup', () => {
  beforeEach(() => {
    useWorktreePlanStore.setState({ bySessionId: {} })
    useGitStore.setState({
      branches: null,
      branchesRepositoryPath: null,
      branchListsByRepositoryPath: {},
      isLoadingBranches: false,
      branchesError: null,
    })
  })

  // Opening a Session in another project flashed "Loading branches…": the project setting and
  // the branch slot follow the Session one after the other.
  it('shows the project’s last read branches while the slot holds another repository’s', () => {
    useGitStore.setState({
      branches: null,
      branchesRepositoryPath: RepositoryPath('/other/project'),
      branchListsByRepositoryPath: { '/test/project': MAIN_BRANCH_RESULT },
      isLoadingBranches: true,
    })

    const { result } = renderHook(() =>
      useSessionContextRow({
        sessionId: null,
        projectPath: '/test/project',
        isFirstMessage: true,
        session: null,
        defaultWorkspaceKind: 'local',
      }),
    )

    expect(result.current.branchStatus).toBe('ready')
    expect(result.current.branchNames).toEqual(['main'])
  })

  it('registers a base-ref pick under the plan key a send waits on', async () => {
    /*
     * The reported bug's critical wire: a pick on an existing Session is a Session Control
     * handoff, and the send gate waits on the write registered under `worktreePlanKey(session)`.
     * A mis-keyed or missing `trackWorktreePlanWrite` here would leave every other test green
     * while the send overtook the pick again and the worktree forked from the previous branch.
     */
    const sessionId = SessionId('session-pick')
    let settle = () => {}
    mutateSessionControl.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = () => resolve({ outcome: { effect: 'session-handed-off' } })
        }),
    )
    const { result } = renderHook(() =>
      useSessionContextRow({
        sessionId,
        projectPath: '/test/project',
        isFirstMessage: true,
        session: null,
        defaultWorkspaceKind: 'worktree',
      }),
    )

    act(() => result.current.setBaseRef('develop'))

    const pending = pendingWorktreePlanWrite(String(sessionId))
    expect(pending).toBeInstanceOf(Promise)

    await act(async () => {
      settle()
      await pending
    })
    expect(pendingWorktreePlanWrite(String(sessionId))).toBeUndefined()
  })

  it('preserves a projectless Workspace kind choice while branches load for the selected project', () => {
    const initialProps: { projectPath: string | null } = { projectPath: null }
    const { result, rerender } = renderHook(
      ({ projectPath }: { projectPath: string | null }) =>
        useSessionContextRow({
          sessionId: null,
          projectPath,
          isFirstMessage: true,
          session: null,
          defaultWorkspaceKind: 'local',
        }),
      { initialProps },
    )

    expect(result.current.visible).toBe(true)
    expect(result.current.branchStatus).toBe('project-required')

    act(() => result.current.setWorkspaceKind('worktree'))
    expect(result.current.workspaceKind).toBe('worktree')
    expect(
      useWorktreePlanStore.getState().bySessionId[PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY],
    ).toEqual({ workspaceKind: 'worktree' })

    // Project selection starts, then the user changes the still-visible control
    // before preference persistence publishes the selected project path.
    act(() => prepareDraftWorktreePlan(null, '/test/project'))
    act(() => result.current.setWorkspaceKind('local'))
    rerender({ projectPath: '/test/project' })

    expect(result.current.workspaceKind).toBe('local')
    expect(result.current.branchStatus).toBe('loading')

    act(() => {
      useGitStore.setState({
        branches: MAIN_BRANCH_RESULT,
        branchesRepositoryPath: RepositoryPath('/test/project'),
        isLoadingBranches: false,
        branchesError: null,
      })
    })

    expect(result.current.branchStatus).toBe('ready')
    expect(result.current.baseRef).toBe('main')
    expect(result.current.branchNames).toEqual(['main'])

    act(() => result.current.setWorkspaceKind('worktree'))
    expect(result.current.workspaceKind).toBe('worktree')

    act(() => result.current.setBaseRef('develop'))

    expect(result.current.workspaceKind).toBe('worktree')
    expect(result.current.baseRef).toBe('develop')

    act(() => useGitStore.setState({ isLoadingBranches: true }))
    expect(result.current.branchStatus).toBe('ready')
    expect(result.current.branchNames).toEqual(['main'])

    act(() =>
      useGitStore.setState({
        isLoadingBranches: false,
        branches: {
          currentBranch: null,
          branches: [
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
      }),
    )
    expect(result.current.branchStatus).toBe('ready')
    expect(result.current.branchNames).toEqual([])

    act(() => useGitStore.setState({ branchesError: 'refresh failed' }))
    expect(result.current.branchStatus).toBe('error')
    expect(result.current.branchNames).toEqual([])
  })

  it('persists default branch and remote-start default when switching an unsent local Session to worktree', async () => {
    const sessionId = SessionId('session-switch')
    mutateSessionControl.mockResolvedValueOnce({ outcome: { effect: 'session-handed-off' } })
    useGitStore.setState({
      branchesRepositoryPath: RepositoryPath('/test/project'),
      branches: {
        currentBranch: 'feat/local',
        branches: [
          {
            name: 'main',
            localName: 'main',
            fullName: 'refs/heads/main',
            isCurrent: false,
            isDefault: true,
            isRemote: false,
            upstream: 'origin/main',
            ahead: 0,
            behind: 0,
          },
          {
            name: 'feat/local',
            localName: 'feat/local',
            fullName: 'refs/heads/feat/local',
            isCurrent: true,
            isDefault: false,
            isRemote: false,
            upstream: null,
            ahead: 0,
            behind: 0,
          },
        ],
      },
      isLoadingBranches: false,
      branchesError: null,
    })

    const { result } = renderHook(() =>
      useSessionContextRow({
        sessionId,
        projectPath: '/test/project',
        isFirstMessage: true,
        session: {
          workspaceKind: 'local',
          worktreePath: null,
          worktreeBaseRef: null,
          worktreeStartFromOrigin: false,
        },
        defaultWorkspaceKind: 'local',
        defaultStartFromOrigin: true,
      }),
    )

    expect(result.current.workspaceKind).toBe('local')
    expect(result.current.baseRef).toBe('feat/local')
    expect(result.current.startFromOrigin).toBe(false)

    act(() => result.current.setWorkspaceKind('worktree'))

    expect(result.current.workspaceKind).toBe('worktree')
    expect(result.current.baseRef).toBe('main')
    expect(result.current.startFromOrigin).toBe(true)

    const pending = pendingWorktreePlanWrite(String(sessionId))
    await act(async () => {
      await pending
    })
    expect(mutateSessionControl).toHaveBeenCalledWith(
      expect.objectContaining({
        command: expect.objectContaining({
          workspace: {
            mode: 'new-worktree',
            baseRef: 'main',
            startFromOrigin: true,
          },
        }),
      }),
    )
  })
})

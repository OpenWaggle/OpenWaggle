import { SessionId } from '@shared/types/brand'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { useWorktreePlanStore } from '../../state/worktree-plan-store'
import { pendingWorktreePlanWrite } from '../../state/worktree-plan-writes'
import { useSessionContextRow } from '../useSessionContextRow'

const { mutateSessionControl } = vi.hoisted(() => ({ mutateSessionControl: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ mutateSessionControl }),
}))

const SESSION = SessionId('session-refused')
const SENTENCE =
  'Submodule lib has a submodule of its own, lib/deep, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in lib/deep first.'

function refuse(message?: string) {
  mutateSessionControl.mockResolvedValueOnce({
    outcome: {
      operation: 'handoff',
      effect: 'rejected',
      sessionId: SESSION,
      code: 'workspace_submodule_refused',
      kind: 'conflict',
      ...(message === undefined ? {} : { message }),
    },
  })
}

function renderRow() {
  return renderHook(() =>
    useSessionContextRow({
      sessionId: SESSION,
      projectPath: '/test/project',
      isFirstMessage: true,
      session: null,
      defaultWorkspaceKind: 'local',
    }),
  )
}

async function settlePick() {
  await act(async () => {
    await pendingWorktreePlanWrite(String(SESSION))
  })
}

/*
 * A composer pick on an existing Session is a Workspace handoff. When the Session Host refused it,
 * for example for a submodule it cannot carry, the row kept showing the pick and the person saw
 * nothing: the hook only logged "Session handoff was rejected: workspace_submodule_refused".
 */
describe('a composer Workspace pick the Session Host refuses', () => {
  beforeEach(() => {
    mutateSessionControl.mockReset()
    useWorktreePlanStore.setState({ bySessionId: {} })
    useUIStore.setState({ toastMessage: null, toastData: null })
  })

  it('says why in an error toast and puts the Workspace kind back', async () => {
    refuse(SENTENCE)
    const { result } = renderRow()

    act(() => result.current.setWorkspaceKind('worktree'))
    expect(result.current.workspaceKind).toBe('worktree')
    await settlePick()

    expect(useUIStore.getState().toastData).toMatchObject({
      message: `Could not change where this Session runs: ${SENTENCE}`,
      variant: 'error',
    })
    expect(result.current.workspaceKind).toBe('local')
  })

  it('puts a refused base branch back to the one the Session has', async () => {
    mutateSessionControl.mockResolvedValue({ outcome: { effect: 'session-handed-off' } })
    const { result } = renderRow()
    act(() => result.current.setWorkspaceKind('worktree'))
    act(() => result.current.setBaseRef('main'))
    await settlePick()
    refuse(SENTENCE)

    act(() => result.current.setBaseRef('feature'))
    await settlePick()

    expect(result.current.baseRef).toBe('main')
    expect(useUIStore.getState().toastData?.message).toBe(
      `Could not change where this Session runs: ${SENTENCE}`,
    )
  })

  it('names the refusal code when the Session Host wrote no sentence', async () => {
    refuse()
    const { result } = renderRow()

    act(() => result.current.setWorkspaceKind('worktree'))
    await settlePick()

    expect(useUIStore.getState().toastData?.message).toBe(
      'Could not change where this Session runs: The Session Host refused it (workspace_submodule_refused).',
    )
  })

  it('keeps a pick made after the refused one', async () => {
    let refuseLater = () => {}
    mutateSessionControl.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          refuseLater = () =>
            resolve({
              outcome: {
                operation: 'handoff',
                effect: 'rejected',
                sessionId: SESSION,
                code: 'workspace_submodule_refused',
                kind: 'conflict',
                message: SENTENCE,
              },
            })
        }),
    )
    mutateSessionControl.mockResolvedValueOnce({ outcome: { effect: 'session-handed-off' } })
    const { result } = renderRow()

    act(() => result.current.setWorkspaceKind('worktree'))
    act(() => result.current.setBaseRef('develop'))
    await act(async () => {
      refuseLater()
      await pendingWorktreePlanWrite(String(SESSION))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    // The refusal was heard, and it did not undo the newer pick.
    expect(useUIStore.getState().toastData?.message).toContain(SENTENCE)
    expect(result.current.workspaceKind).toBe('worktree')
    expect(result.current.baseRef).toBe('develop')
  })
})

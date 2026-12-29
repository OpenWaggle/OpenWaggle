import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createGitWorktreeMock, runGitMock } = vi.hoisted(() => ({
  createGitWorktreeMock: vi.fn(),
  runGitMock: vi.fn(),
}))

vi.mock('../../../git/worktree', () => ({
  createGitWorktree: (...args: unknown[]) => createGitWorktreeMock(...args),
}))
vi.mock('../../../git/run-git', () => ({
  runGit: (...args: unknown[]) => runGitMock(...args),
}))

import { createWorktreeFor, readCheckedOutWorktreeBranch } from '../session-worktree-birth-support'

describe('session-worktree-birth-support guards', () => {
  beforeEach(() => {
    createGitWorktreeMock.mockReset().mockResolvedValue({ ok: true, message: 'ok', path: '/wt' })
    runGitMock.mockReset()
  })

  it('sets requireNewBranch only for explicit non-placeholder custom branches', async () => {
    const workspace = {
      id: 'ws-1',
      projectPath: '/repo',
      kind: 'managed-worktree' as const,
      workingPath: '/wt',
      lifecycleState: 'pending' as const,
      worktreeBranch: 'ow/session-timeout',
      worktreeBaseRef: 'main',
      worktreeStartFromOrigin: false,
      handoffSeedRef: null,
      handoffSeedBaseRef: null,
      handoffSeedState: 'none' as const,
    }
    await createWorktreeFor(
      workspace,
      '/repo',
      { path: '/wt', branch: 'ow/session-timeout', baseRef: 'main' },
      undefined,
      'sess-1',
    )
    expect(createGitWorktreeMock).toHaveBeenLastCalledWith(
      '/repo',
      expect.objectContaining({ branch: 'ow/session-timeout' }),
      expect.objectContaining({ requireNewBranch: true }),
    )

    await createWorktreeFor(
      { ...workspace, worktreeBranch: 'ow/session-ws-1' },
      '/repo',
      { path: '/wt', branch: 'ow/session-ws-1', baseRef: 'main' },
      undefined,
      'sess-1',
    )
    const lastOptions = createGitWorktreeMock.mock.calls.at(-1)?.[2]
    expect(lastOptions).not.toHaveProperty('requireNewBranch')
  })

  it('reads a valid branch and returns undefined on detached HEAD or invalid output', async () => {
    runGitMock.mockResolvedValueOnce({ code: 0, stdout: 'ow/fix-bug\n', stderr: '' })
    await expect(readCheckedOutWorktreeBranch('/wt')).resolves.toBe('ow/fix-bug')

    runGitMock.mockResolvedValueOnce({ code: 1, stdout: '', stderr: '' })
    await expect(readCheckedOutWorktreeBranch('/wt')).resolves.toBeUndefined()

    runGitMock.mockResolvedValueOnce({ code: 0, stdout: '/repo/.git\n', stderr: '' })
    await expect(readCheckedOutWorktreeBranch('/wt')).resolves.toBeUndefined()
  })
})

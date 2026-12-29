import { beforeEach, describe, expect, it, vi } from 'vitest'

const { runGitMock } = vi.hoisted(() => ({
  runGitMock: vi.fn(async (_cwd: string, _args: readonly string[]) => ({
    code: 0,
    stdout: '',
    stderr: '',
  })),
}))

vi.mock('../run-git', () => ({ runGit: runGitMock }))
vi.mock('../../../services/git/mutation-lock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/git/mutation-lock')>()),
  runWithGitMutationLock: async (_repo: string, fn: () => Promise<unknown>) => fn(),
}))

const { renameWorktreeBranchSafely } = await import('../worktree-branch-rename')

describe('renameWorktreeBranchSafely', () => {
  beforeEach(() => {
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  })

  it('renames directly when the desired branch does not exist yet', async () => {
    runGitMock.mockImplementation(async (_cwd, args) => {
      if (args[0] === 'show-ref') return { code: 1, stdout: '', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(
      renameWorktreeBranchSafely({
        primaryPath: '/repo',
        worktreePath: '/wt/1',
        currentBranch: 'ow/session-1',
        desiredBranch: 'ow/fix-login',
        fallbackSuffix: 'deadbeef',
      }),
    ).resolves.toBe('ow/fix-login')

    expect(runGitMock).toHaveBeenCalledWith('/wt/1', [
      'branch',
      '-m',
      '--',
      'ow/session-1',
      'ow/fix-login',
    ])
  })

  it('appends a numeric suffix when the desired branch already exists', async () => {
    const existing = new Set(['refs/heads/ow/fix-login', 'refs/heads/ow/fix-login-2'])
    runGitMock.mockImplementation(async (_cwd, args) => {
      if (args[0] === 'show-ref') {
        return { code: existing.has(args[3] ?? '') ? 0 : 1, stdout: '', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(
      renameWorktreeBranchSafely({
        primaryPath: '/repo',
        worktreePath: '/wt/1',
        currentBranch: 'ow/session-1',
        desiredBranch: 'ow/fix-login',
        fallbackSuffix: 'deadbeef',
      }),
    ).resolves.toBe('ow/fix-login-3')
  })

  it('keeps the current branch instead of throwing if git branch -m fails', async () => {
    runGitMock.mockImplementation(async (_cwd, args) => {
      if (args[0] === 'show-ref') return { code: 1, stdout: '', stderr: '' }
      return { code: 128, stdout: '', stderr: 'locked' }
    })

    await expect(
      renameWorktreeBranchSafely({
        primaryPath: '/repo',
        worktreePath: '/wt/1',
        currentBranch: 'ow/session-1',
        desiredBranch: 'ow/fix-login',
        fallbackSuffix: 'deadbeef',
      }),
    ).resolves.toBe('ow/session-1')
  })
})

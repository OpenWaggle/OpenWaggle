import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isGitRepositoryMock, runGitMock } = vi.hoisted(() => ({
  isGitRepositoryMock: vi.fn(async () => true),
  runGitMock: vi.fn(
    async (
      _projectPath: string,
      _args: readonly string[],
      _options?: { readonly onStderrChunk?: (chunk: string) => void },
    ) => ({
      code: 0,
      stdout: '',
      stderr: '',
    }),
  ),
}))

vi.mock('../run-git', () => ({
  isGitRepository: isGitRepositoryMock,
  runGit: runGitMock,
}))

const { createGitWorktree } = await import('../worktree')

function gitResult(code: number, stdout = '', stderr = '') {
  return { code, stdout, stderr }
}

describe('createGitWorktree lazy prune, progress, and abort cleanup', () => {
  beforeEach(() => {
    isGitRepositoryMock.mockReset()
    isGitRepositoryMock.mockResolvedValue(true)
    runGitMock.mockReset()
    runGitMock.mockResolvedValue(gitResult(0))
  })

  it('lazily prunes and retries once when git worktree add hits a stale registration', async () => {
    let addAttempts = 0
    runGitMock.mockImplementation(async (_projectPath, args) => {
      if (args[0] === 'show-ref') return gitResult(1)
      if (args.includes('worktree') && args.includes('add')) {
        addAttempts += 1
        return addAttempts === 1
          ? gitResult(128, '', "fatal: '/wt/x' is a missing but already registered worktree")
          : gitResult(0)
      }
      return gitResult(0)
    })

    await expect(
      createGitWorktree('/repo', { path: '/wt/x', branch: 'feat', baseRef: 'main' }),
    ).resolves.toEqual({ ok: true, message: 'Created worktree on feat.', path: '/wt/x' })

    expect(addAttempts).toBe(2)
    expect(runGitMock).toHaveBeenCalledWith('/repo', ['worktree', 'prune'])
  })

  it('passes --no-quiet and emits live checkout percentages from stderr chunks', async () => {
    runGitMock.mockImplementation(async (_projectPath, args, options) => {
      if (args[0] === 'show-ref') return gitResult(1)
      if (args.includes('worktree') && args.includes('add')) {
        options?.onStderrChunk?.('Updating files:  35% (35/100)\r')
        options?.onStderrChunk?.('Updating files: 100% (100/100), done.\n')
      }
      return gitResult(0)
    })
    const percentages: number[] = []
    const result = await createGitWorktree(
      '/repo',
      { path: '/wt/x', branch: 'feat', baseRef: 'main' },
      { onCheckoutProgress: (pct) => percentages.push(pct) },
    )

    expect(result.ok).toBe(true)
    expect(percentages).toEqual([35, 100])
    const addCall = runGitMock.mock.calls.find(
      ([, args]) => args.includes('worktree') && args.includes('add'),
    )
    expect(addCall?.[1]).toContain('--no-quiet')
  })

  it('cleans up newly created worktree and branch when git worktree add is aborted', async () => {
    const controller = new AbortController()
    runGitMock.mockImplementation(async (_projectPath, args) => {
      if (args[0] === 'show-ref') return gitResult(1)
      if (args.includes('worktree') && args.includes('add')) {
        controller.abort()
        return { ...gitResult(1), aborted: true }
      }
      return gitResult(0)
    })

    await expect(
      createGitWorktree(
        '/repo',
        { path: '/wt/x', branch: 'feat', baseRef: 'main' },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(runGitMock).toHaveBeenCalledWith('/repo', ['worktree', 'remove', '--force', '/wt/x'])
    expect(runGitMock).toHaveBeenCalledWith('/repo', ['update-ref', '-d', 'refs/heads/feat'])
  })
})

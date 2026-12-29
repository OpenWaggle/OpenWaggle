import { beforeEach, describe, expect, it, vi } from 'vitest'

const { runGitMock } = vi.hoisted(() => ({
  runGitMock: vi.fn(async (_projectPath: string, _args: readonly string[]) => ({
    code: 0,
    stdout: '',
    stderr: '',
  })),
}))

vi.mock('../run-git', () => ({
  isGitRepository: vi.fn(async () => true),
  networkGitOptions: (timeoutMs: number) => ({ timeoutMs }),
  runGit: runGitMock,
}))

const { fetchWorktreeBaseRef, resolveWorktreeBaseRemote } = await import('../remote-sync')

describe('resolveWorktreeBaseRemote', () => {
  beforeEach(() => {
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  })

  it('uses a local branch configured upstream remote and merge branch even when not origin', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'remote') return { code: 0, stdout: 'origin\nupstream\n', stderr: '' }
      if (args[0] === 'for-each-ref') {
        return {
          code: 0,
          stdout: 'refs/heads/main\tupstream\trefs/heads/release\n',
          stderr: '',
        }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(resolveWorktreeBaseRemote('/repo', 'main')).resolves.toEqual({
      remoteName: 'upstream',
      branchName: 'release',
    })
  })

  it('ignores local "." upstreams and falls back to origin', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'remote') return { code: 0, stdout: 'origin\n', stderr: '' }
      if (args[0] === 'for-each-ref') {
        return {
          code: 0,
          stdout: 'refs/heads/feat\t.\trefs/heads/main\n',
          stderr: '',
        }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(resolveWorktreeBaseRemote('/repo', 'feat')).resolves.toEqual({
      remoteName: 'origin',
      branchName: 'feat',
    })
  })

  it('resolves already remote-qualified refs against configured remotes', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'remote') return { code: 0, stdout: 'upstream\norigin\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(resolveWorktreeBaseRemote('/repo', 'upstream/release/v2')).resolves.toEqual({
      remoteName: 'upstream',
      branchName: 'release/v2',
    })
  })

  it('falls back to the first configured remote in config order when origin is absent', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'remote') return { code: 0, stdout: 'upstream\npersonal-fork\n', stderr: '' }
      if (args[0] === 'for-each-ref') {
        return { code: 0, stdout: 'refs/heads/main\t\t\n', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(resolveWorktreeBaseRemote('/repo', 'main')).resolves.toEqual({
      remoteName: 'upstream',
      branchName: 'main',
    })
  })

  it('returns null for commit SHAs, tags, non-branch revisions, or repositories without remotes', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'remote') return { code: 0, stdout: 'origin\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    await expect(
      resolveWorktreeBaseRemote('/repo', '0123456789abcdef0123456789abcdef01234567'),
    ).resolves.toBeNull()
    await expect(resolveWorktreeBaseRemote('/repo', 'v1.0.0')).resolves.toBeNull()
    await expect(resolveWorktreeBaseRemote('/repo', 'HEAD')).resolves.toBeNull()
    await expect(resolveWorktreeBaseRemote('/repo', 'main~1')).resolves.toBeNull()
    await expect(resolveWorktreeBaseRemote('/repo', '-bad')).resolves.toBeNull()

    runGitMock.mockResolvedValue({ code: 0, stdout: '', stderr: '' })
    await expect(resolveWorktreeBaseRemote('/repo', 'main')).resolves.toBeNull()
  })
})

describe('fetchWorktreeBaseRef', () => {
  beforeEach(() => {
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  })

  it('fetches into refs/remotes/<remote>/<branch> with --no-tags and verifies the commit', async () => {
    await expect(
      fetchWorktreeBaseRef('/repo', { remoteName: 'upstream', branchName: 'main' }),
    ).resolves.toBe('upstream/main')

    expect(runGitMock).toHaveBeenNthCalledWith(
      1,
      '/repo',
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--',
        'upstream',
        '+refs/heads/main:refs/remotes/upstream/main',
      ],
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    )
    expect(runGitMock).toHaveBeenNthCalledWith(2, '/repo', [
      'rev-parse',
      '--verify',
      '--quiet',
      'refs/remotes/upstream/main^{commit}',
    ])
  })

  it('returns null when the fetch fails', async () => {
    runGitMock.mockResolvedValueOnce({ code: 128, stdout: '', stderr: 'offline' })
    await expect(
      fetchWorktreeBaseRef('/repo', { remoteName: 'origin', branchName: 'main' }),
    ).resolves.toBeNull()
    expect(runGitMock).toHaveBeenCalledTimes(1)
  })
})

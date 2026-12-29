import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isGitRepositoryMock, runGitMock } = vi.hoisted(() => ({
  isGitRepositoryMock: vi.fn(async () => true),
  runGitMock: vi.fn(async (_projectPath: string, _args: readonly string[]) => ({
    code: 0,
    stdout: '',
    stderr: '',
  })),
}))

vi.mock('../shared', () => ({
  isGitRepository: isGitRepositoryMock,
  runGit: runGitMock,
}))

const { listGitBranches } = await import('../branch-list')

describe('listGitBranches', () => {
  beforeEach(() => {
    isGitRepositoryMock.mockReset().mockResolvedValue(true)
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  })

  it('marks the primary remote HEAD target as default, sorts it first, and skips git reflog', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'rev-parse') return { code: 0, stdout: 'feat/wip\n', stderr: '' }
      if (args[0] === 'remote') return { code: 0, stdout: 'origin\n', stderr: '' }
      if (args[0] === 'for-each-ref') {
        return {
          code: 0,
          stdout: [
            'refs/heads/feat/wip\tfeat/wip\torigin/feat/wip\t*\t\t200\t',
            'refs/heads/develop\tdevelop\torigin/develop\t \t\t100\t',
            'refs/remotes/origin/HEAD\torigin/HEAD\t\t \t\t\trefs/remotes/origin/develop',
            'refs/remotes/origin/develop\torigin/develop\t\t \t\t100\t',
          ].join('\n'),
          stderr: '',
        }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    const result = await listGitBranches('/repo')

    expect(result.currentBranch).toBe('feat/wip')
    expect(result.branches.map((b) => ({ name: b.name, isDefault: b.isDefault }))).toEqual([
      { name: 'develop', isDefault: true },
      { name: 'feat/wip', isDefault: false },
      { name: 'origin/develop', isDefault: false },
    ])
    expect(runGitMock).not.toHaveBeenCalledWith('/repo', expect.arrayContaining(['reflog']))
  })

  it('falls back to conventional main/master when no remote HEAD symref exists', async () => {
    runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) => {
      if (args[0] === 'rev-parse') return { code: 0, stdout: 'feat/wip\n', stderr: '' }
      if (args[0] === 'remote') return { code: 0, stdout: '', stderr: '' }
      if (args[0] === 'for-each-ref') {
        return {
          code: 0,
          stdout: [
            'refs/heads/feat/wip\tfeat/wip\t\t*\t\t200\t',
            'refs/heads/main\tmain\t\t \t\t100\t',
          ].join('\n'),
          stderr: '',
        }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    const result = await listGitBranches('/repo')
    expect(result.branches[0]).toMatchObject({ name: 'main', isDefault: true })
  })
})

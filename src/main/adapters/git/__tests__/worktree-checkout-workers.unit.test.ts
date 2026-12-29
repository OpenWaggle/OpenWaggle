import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isGitRepositoryMock, runGitMock } = vi.hoisted(() => ({
  isGitRepositoryMock: vi.fn(async () => true),
  runGitMock: vi.fn(async (_projectPath: string, _args: readonly string[]) => ({
    code: 0,
    stdout: '',
    stderr: '',
  })),
}))

vi.mock('../run-git', () => ({
  isGitRepository: isGitRepositoryMock,
  runGit: runGitMock,
}))

const { createGitWorktree, defaultCheckoutWorkers } = await import('../worktree')

describe('worktree checkout.workers', () => {
  beforeEach(() => {
    isGitRepositoryMock.mockReset().mockResolvedValue(true)
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  })

  it('caps default checkout workers to 6 on macOS APFS and uses 0 on other platforms', () => {
    expect(defaultCheckoutWorkers('darwin', 16)).toBe('6')
    expect(defaultCheckoutWorkers('darwin', 4)).toBe('4')
    expect(defaultCheckoutWorkers('linux', 16)).toBe('0')
    expect(defaultCheckoutWorkers('win32', 8)).toBe('0')
  })

  it('respects an explicit checkout.workers git config instead of overriding it', async () => {
    runGitMock.mockImplementation(async (_path: string, args: readonly string[]) => {
      if (args[0] === 'config' && args[2] === 'checkout.workers') {
        return { code: 0, stdout: '2\n', stderr: '' }
      }
      if (args[0] === 'show-ref') return { code: 1, stdout: '', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    await createGitWorktree('/repo', { path: '/wt/x', branch: 'ow/new', baseRef: 'main' })

    const addCall = runGitMock.mock.calls
      .map((call) => call[1])
      .find((args: readonly string[]) => args.includes('worktree') && args.includes('add'))
    expect(addCall).toEqual(['worktree', 'add', '--no-track', '-b', 'ow/new', '/wt/x', 'main'])
  })
})

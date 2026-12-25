import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isGitRepositoryMock, runGitMock } = vi.hoisted(() => ({
  isGitRepositoryMock: vi.fn(),
  runGitMock: vi.fn(),
}))

vi.mock('../shared', () => ({ isGitRepository: isGitRepositoryMock, runGit: runGitMock }))
vi.mock('../repository-root', () => ({ resolveRepositoryRoot: async () => '/work/app' }))

import { commitGit } from '../commit'

/**
 * A commit whose preflight passed and whose `git commit` then fails with `stderr`, as when the
 * worktree is removed between the two. Only the staged changes are committed, so nothing is staged.
 */
async function commitFailingWith(stderr: string) {
  runGitMock.mockImplementation(async (_cwd: string, args: readonly string[]) =>
    args.includes('commit')
      ? { stdout: '', stderr, code: 128 }
      : { stdout: '', stderr: '', code: 0 },
  )
  return commitGit('/work/app', {
    message: 'Commit',
    amend: false,
    includeUnstaged: false,
    paths: [],
  })
}

// Each `git commit` failure as the Git version named prints it in the C locale.
describe('commitGit when git commit fails', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    isGitRepositoryMock.mockResolvedValue(true)
  })

  it.each([
    { git: '2.53', stderr: 'fatal: not a git repository: /work/gone\n' },
    {
      git: '2.56',
      stderr: 'fatal: gitfile does not point to a valid repository: /work/app/.git\n',
    },
    {
      git: '2.53',
      stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
    },
    { git: '2.56', stderr: "fatal: not a regular file: '/work/app/.git'\n" },
    { git: '2.56', stderr: "fatal: error reading '/work/app/.git'\n" },
  ])(
    'says the folder is not a Git repository when Git reaches none (Git $git)',
    async ({ stderr }) => {
      await expect(commitFailingWith(stderr)).resolves.toEqual({
        ok: false,
        code: 'not-git-repo',
        message: 'Selected folder is not a Git repository.',
      })
    },
  )

  it.each([
    'fatal: invalid gitfile format: /work/app/.git\n',
    'fatal: no path in gitfile: /work/app/.git\n',
    "fatal: Unable to create '/work/app/.git/index.lock': File exists.\n",
  ])('passes any other failure on as Git said it: %j', async (stderr) => {
    await expect(commitFailingWith(stderr)).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: stderr.trim(),
    })
  })
})

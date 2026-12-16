import { beforeEach, describe, expect, it, vi } from 'vitest'

const runGitMock = vi.fn()
const isGitRepositoryMock = vi.fn()

// The working-tree diff and the untracked listing stream Git's output; nothing to stream here.
vi.mock('../../../adapters/git/stream-git', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../adapters/git/stream-git')>()),
  streamGit: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
}))

vi.mock('../shared', () => ({
  isGitRepository: (projectPath: string) => isGitRepositoryMock(projectPath),
  runGit: (projectPath: string, args: readonly string[], options?: unknown) =>
    runGitMock(projectPath, args, options),
  stripSurroundingQuotes: (value: string) => value,
}))

import { getGitBranchDiff, getGitDiff, getGitStatus } from '../status-service'

function gitResult(code: number, stdout = '', stderr = '') {
  return { code, stdout, stderr }
}

/**
 * Loading a diff fails for ordinary reasons -- a folder that is not a repository, a
 * base ref the user typed that no longer resolves. These assert those arrive as
 * typed results, so callers branch on `ok` rather than wrapping every call in
 * try/catch (#152).
 */
describe('diff loading returns typed results', () => {
  beforeEach(() => {
    runGitMock.mockReset()
    isGitRepositoryMock.mockReset()
  })

  it('reports a non-repository folder instead of throwing', async () => {
    isGitRepositoryMock.mockResolvedValue(false)

    await expect(getGitDiff('/not/a/repo')).resolves.toEqual({
      ok: false,
      code: 'not-git-repo',
      message: 'Selected folder is not a Git repository.',
    })
    await expect(getGitBranchDiff('/not/a/repo', 'main')).resolves.toEqual({
      ok: false,
      code: 'not-git-repo',
      message: 'Selected folder is not a Git repository.',
    })
    expect(runGitMock).not.toHaveBeenCalled()
  })

  it('reports an unresolvable base ref as bad-revision', async () => {
    isGitRepositoryMock.mockResolvedValue(true)
    runGitMock.mockResolvedValue(gitResult(128, '', 'fatal: Needed a single revision'))

    await expect(getGitBranchDiff('/repo', 'gone')).resolves.toEqual({
      ok: false,
      code: 'bad-revision',
      message: 'Base ref "gone" could not be resolved.',
    })
  })

  it('reports a failing diff command as unknown, carrying git stderr', async () => {
    isGitRepositoryMock.mockResolvedValue(true)
    runGitMock
      .mockResolvedValueOnce(gitResult(0)) // rev-parse --verify base^{commit}
      .mockResolvedValueOnce(gitResult(1, '', 'fatal: bad object'))

    await expect(getGitBranchDiff('/repo', 'main')).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: 'fatal: bad object',
    })
  })

  it('returns parsed files on success', async () => {
    isGitRepositoryMock.mockResolvedValue(true)
    const patch = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
    ].join('\n')
    runGitMock.mockResolvedValueOnce(gitResult(0)).mockResolvedValueOnce(gitResult(0, patch))

    const result = await getGitBranchDiff('/repo', 'main')

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected success')
    expect(result.files).toHaveLength(1)
    expect(result.files[0]?.path).toBe('a.ts')
  })

  it('resolves an empty base ref to the default branch before diffing', async () => {
    isGitRepositoryMock.mockResolvedValue(true)
    runGitMock.mockImplementation((_path: string, args: readonly string[]) => {
      if (args[0] === 'symbolic-ref') return Promise.resolve(gitResult(0, 'origin/main\n'))
      if (args[0] === 'rev-parse') return Promise.resolve(gitResult(0, 'abc123\n'))
      return Promise.resolve(gitResult(0, ''))
    })

    const result = await getGitBranchDiff('/repo', '   ')

    // The ref Automatic chose is reported so the user can audit which base was used.
    expect(result).toEqual({ ok: true, files: [], resolvedBaseRef: 'origin/main' })
    // A three-dot diff against the resolved default branch, not the working-tree diff.
    const diffCall = runGitMock.mock.calls.find((call) => call[1]?.includes('diff'))
    expect(diffCall?.[1]).toEqual([
      // Path quoting is disabled on every read whose output becomes a path we hand back to git.
      '-c',
      'core.quotePath=false',
      'diff',
      // The options every diff whose patch is read passes (PINNED_DIFF_OPTIONS).
      '--patch',
      '--no-color',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      '--submodule=short',
      '--no-relative',
      '--no-ext-diff',
      '--find-renames',
      'origin/main...HEAD',
      '--',
    ])
  })

  it('falls back to the working-tree diff when no default branch resolves', async () => {
    isGitRepositoryMock.mockResolvedValue(true)
    runGitMock.mockImplementation((_path: string, args: readonly string[]) => {
      // Nothing advertises a default branch, and no candidate ref exists: `rev-parse --verify`
      // fails for origin/HEAD, the configured default, and the conventional main/master.
      if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] !== 'HEAD') {
        return Promise.resolve(gitResult(1, ''))
      }
      return Promise.resolve(gitResult(0, ''))
    })

    const result = await getGitBranchDiff('/repo', '   ')

    // Flagged, so the panel can say it is showing a different scope than the one advertised.
    expect(result).toEqual({ ok: true, files: [], automaticFellBackToWorkingTree: true })
    // The working-tree path also shells out to `git diff`, so assert on the three-dot form:
    // no `<ref>...HEAD` range means no branch comparison was attempted.
    expect(
      runGitMock.mock.calls.some((call) => call[1]?.some((arg: string) => arg.endsWith('...HEAD'))),
    ).toBe(false)
    expect(
      runGitMock.mock.calls.some(
        (call) => call[1]?.[0] === 'rev-parse' && call[1]?.at(-1) === 'HEAD',
      ),
    ).toBe(true)
  })

  it('refuses to report a failed status read as a clean tree', async () => {
    /*
     * The exit code of `git status --porcelain=v1` was ignored, so a failed read - an index.lock held by
     * another git process is the everyday case - parsed as empty stdout and came back `clean: true` with no
     * changed files. The renderer's guard against exactly this only sees a rejected call, so Commit offered
     * nothing to commit and the quick action showed a clean tree, both silently.
     */
    // `getGitStatus` reads that the folder is a work tree from its `rev-parse`.
    runGitMock.mockImplementation(async (_path: string, args: readonly string[]) => {
      if (args.includes('--porcelain=v1')) {
        return { code: 1, stdout: '', stderr: 'fatal: Unable to create index.lock: File exists' }
      }
      const stdout = args.includes('--is-inside-work-tree') ? 'true\nmain\n' : ''
      return { code: 0, stdout, stderr: '' }
    })

    await expect(getGitStatus('/repo')).rejects.toThrow(/index\.lock/u)
  })
})

import { describe, expect, it, vi } from 'vitest'

const git = vi.hoisted(() => ({ runGit: vi.fn() }))
vi.mock('../run-git', () => ({ runGit: git.runGit }))
vi.mock('node:fs/promises', () => ({ realpath: async (path: string) => path }))

import { resolveOwningProjectPath } from '../owning-project-path'

describe('resolveOwningProjectPath', () => {
  it('keeps a folder git reports is not a repository as its own project', async () => {
    git.runGit.mockResolvedValue({ stdout: '', stderr: 'not a git repository', code: 128 })
    await expect(resolveOwningProjectPath('/plain')).resolves.toBe('/plain')
  })

  // A worktree must never fall back to its own branch copy because git failed to start.
  it.each([
    { failure: 'a spawn failure', result: { executionFailed: true } },
    { failure: 'a timeout', result: { timedOut: true } },
  ])('fails the read on $failure instead of guessing', async ({ result }) => {
    git.runGit.mockResolvedValue({ stdout: '', stderr: '', code: 1, ...result })
    await expect(resolveOwningProjectPath('/worktree')).rejects.toThrow(/Git could not run/)
  })
})

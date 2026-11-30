import { describe, expect, it, vi } from 'vitest'

const fs = vi.hoisted(() => ({ gitEntries: new Set<string>() }))
const git = vi.hoisted(() => ({ runGit: vi.fn() }))
vi.mock('../run-git', () => ({ runGit: git.runGit }))
vi.mock('node:fs/promises', () => ({
  realpath: async (path: string) => path,
  lstat: async (path: string) => {
    if (fs.gitEntries.has(path)) return {}
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  },
}))

import { resolveOwningProjectPath } from '../owning-project-path'

describe('resolveOwningProjectPath', () => {
  it('keeps a folder git reports is not a repository as its own project', async () => {
    fs.gitEntries.clear()
    git.runGit.mockResolvedValue({ stdout: '', stderr: 'not a git repository', code: 128 })
    await expect(resolveOwningProjectPath('/plain')).resolves.toBe('/plain')
  })

  it('keeps a plain folder as its own project when Git is not installed', async () => {
    fs.gitEntries.clear()
    git.runGit.mockResolvedValue({ stdout: '', stderr: '', code: 1, executionFailed: true })
    await expect(resolveOwningProjectPath('/plain/app')).resolves.toBe('/plain/app')
  })

  // A worktree must never fall back to its own branch copy because Git failed to run.
  it.each([
    { failure: 'a spawn failure inside a checkout', result: { executionFailed: true } },
    { failure: 'a timeout', result: { timedOut: true } },
  ])('fails the read on $failure instead of guessing', async ({ result }) => {
    fs.gitEntries.clear()
    fs.gitEntries.add('/repo-wt/.git')
    git.runGit.mockResolvedValue({ stdout: '', stderr: '', code: 1, ...result })
    await expect(resolveOwningProjectPath('/repo-wt/packages')).rejects.toThrow(/Git could not run/)
  })
})

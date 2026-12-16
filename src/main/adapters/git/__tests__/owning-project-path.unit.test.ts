import * as Effect from 'effect/Effect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeFileInfo, systemFailure } from './file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'

const fs = vi.hoisted(() => ({ gitEntries: new Set<string>() }))
const git = vi.hoisted(() => ({ runGit: vi.fn() }))
vi.mock('../run-git', () => ({ runGit: git.runGit }))

import { resolveOwningProjectPath } from '../owning-project-path'

// Every folder the stored-case real path walks is there, in the case it is typed; a `.git` entry
// is there only where the test puts one.
beforeAll(() => {
  installFileSystemOverrides(() => ({
    realPath: (path) => Effect.succeed(path),
    stat: () => Effect.succeed(fakeFileInfo('Directory')),
    readDirectory: () => Effect.succeed([]),
    lstat: (path) =>
      fs.gitEntries.has(path)
        ? Effect.succeed(fakeFileInfo('File'))
        : path.endsWith('/.git')
          ? Effect.fail(systemFailure({ code: 'ENOENT', method: 'lstat', path }))
          : Effect.succeed(fakeFileInfo('Directory')),
  }))
})
afterAll(restoreNodePlatformServices)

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

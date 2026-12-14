import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  gitDirOf,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const UNREADABLE = 'Its submodules could not be checked, so removing it could lose their work.'

/*
 * Review round 6 of #610 (A-P2). Removal forces Git only when every repository under the
 * worktree's `modules` is a checked-out submodule found clean, but it read a repository by
 * following its HEAD: one whose HEAD is a link to a branch only in `packed-refs`
 * (`core.preferSymlinkRefs`) was no repository, and a folder there that is none at all was passed
 * over. Both were deleted with what they held.
 */
describe('removing a worktree whose modules folder holds more than checked-out repositories', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it while a deinitialized submodule whose HEAD is a dangling link holds a stash',
    async () => {
      fixture = await worktreeWithSubmodules('A', 'B')
      const submodule = path.join(fixture.worktree, 'B')
      const gitDir = await gitDirOf(submodule)
      await fs.writeFile(path.join(submodule, 'lib.txt'), 'mine\n')
      await gitAsTester(submodule, ['stash', '--quiet'])
      await git(submodule, ['switch', '--quiet', 'main'])
      await git(submodule, ['pack-refs', '--all'])
      // As `core.preferSymlinkRefs` writes HEAD, made by hand: a Git that no longer honours the
      // setting would leave a file, and the test would not be about a link.
      await fs.rm(path.join(gitDir, 'HEAD'))
      await fs.symlink('refs/heads/main', path.join(gitDir, 'HEAD'))
      await expect(git(submodule, ['symbolic-ref', 'HEAD'])).resolves.toBe('refs/heads/main')
      await git(fixture.worktree, ['submodule', 'deinit', '--quiet', 'B'])
      const head = await fs.lstat(path.join(gitDir, 'HEAD'))
      expect(head.isSymbolicLink()).toBe(true)
      await expect(fs.stat(path.join(gitDir, 'HEAD'))).rejects.toThrow()

      await expectKept(
        fixture,
        'Submodule B is no longer checked out. Check it out, or force-remove to discard it.',
        [path.join(gitDir, 'packed-refs')],
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it, as one it cannot check, while a folder there that is no repository holds a file',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      const held = path.join(await gitDirOf(worktree), 'modules', 'X', 'notes.txt')
      await fs.mkdir(path.join(path.dirname(held), 'objects'), { recursive: true })
      await fs.writeFile(held, 'mine\n')

      const result = await removeGitWorktree(repository, { path: worktree })

      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree', message: UNREADABLE })
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree })
      expect(validated.message).toBe(UNREADABLE)
      await expect(submoduleRemovalRefusal(worktree)).resolves.toBe(UNREADABLE)
      await expect(exists(held)).resolves.toBe(true)
      await expect(exists(worktree)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Review round 7 of #610 (A-P2, K6): Git refuses a worktree for its `modules` folder alone.
  it.each([
    ['empty', []],
    ['holding only empty folders', ['libs/a']],
  ])(
    'removes it when the modules folder of a removed submodule is %s',
    async (_shape, folders) => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      const modules = path.join(await gitDirOf(worktree), 'modules')
      await git(worktree, ['submodule', 'deinit', '--quiet', '--force', 'A'])
      await fs.rm(path.join(modules, 'A'), { recursive: true, force: true })
      await git(worktree, ['rm', '--quiet', '--force', 'A'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'drop A'])
      for (const folder of folders) await fs.mkdir(path.join(modules, folder), { recursive: true })
      await expect(exists(modules)).resolves.toBe(true)
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')
      await expect(submoduleRemovalRefusal(worktree)).resolves.toBeNull()

      const result = await removeGitWorktree(repository, { path: worktree })

      expect(result, result.message).toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Review round 7 of #610 (A, limits): Finder's view settings are no one's work.
  it(
    'removes it when its modules folder also holds a file an operating system leaves',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      await fs.writeFile(path.join(await gitDirOf(worktree), 'modules', '.DS_Store'), 'view')
      await expect(submoduleRemovalRefusal(worktree)).resolves.toBeNull()

      const result = await removeGitWorktree(repository, { path: worktree })

      expect(result, result.message).toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

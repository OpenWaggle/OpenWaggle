import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree } from '../git/worktree'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const markedEdits = (name: string) =>
  `Submodule ${name} has changes in files Git is told not to look at (skip-worktree or assume-unchanged). Clear the mark and commit them, or force-remove to discard them.`

/*
 * Review round 6 of #610 (A residual). `git status` does not look at a file marked skip-worktree
 * or assume-unchanged, so a clean submodule's edit under such a mark was deleted with the
 * worktree. Removal now compares each marked file on disk with its index entry; a marked file
 * that is not on disk, as a sparse checkout leaves it, holds nothing.
 */
describe('removing a worktree whose submodule has an edit under a skip-worktree mark', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it.each([['--skip-worktree'], ['--assume-unchanged']])(
    'keeps it while a file marked %s holds an edit',
    async (mark) => {
      fixture = await worktreeWithSubmodules('A')
      const edited = path.join(fixture.worktree, 'A', 'lib.txt')
      await git(path.join(fixture.worktree, 'A'), ['update-index', mark, 'lib.txt'])
      await fs.writeFile(edited, 'hidden edit\n')
      await expect(git(path.join(fixture.worktree, 'A'), ['status', '--porcelain'])).resolves.toBe(
        '',
      )

      await expectKept(fixture, markedEdits('A'), [edited])
      await expect(fs.readFile(edited, 'utf8')).resolves.toBe('hidden edit\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes it when the marked file is only missing from the disk, as a sparse checkout leaves it',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      await git(path.join(worktree, 'A'), ['update-index', '--skip-worktree', 'lib.txt'])
      await fs.rm(path.join(worktree, 'A', 'lib.txt'))

      await expect(removeGitWorktree(repository, { path: worktree })).resolves.toMatchObject({
        ok: true,
      })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

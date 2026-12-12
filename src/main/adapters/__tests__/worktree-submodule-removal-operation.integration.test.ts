import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run-git'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  expectKept,
  gitDirOf,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const inTheMiddleOf = (name: string, operation: string) =>
  `Submodule ${name} is in the middle of ${operation}. Finish or abort it, or force-remove to discard it.`

/*
 * Review round 6 of #610 (A, one more pass). A submodule stopped in a rebase or a bisect can read
 * clean in `git status`, and the state of either is in its Git directory, which the forced
 * removal deleted with the worktree. Such a submodule now keeps it.
 */
describe('removing a worktree whose submodule is in the middle of an operation', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it while a submodule is stopped in a rebase with nothing to commit',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const submodule = path.join(fixture.worktree, 'A')
      // `--exec false` stops after replaying its one commit where it was, clean.
      const stopped = await runGit(submodule, ['rebase', '--exec', 'false', '--root'])
      expect(stopped.code).not.toBe(0)
      await expect(git(submodule, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(fixture, inTheMiddleOf('A', 'a rebase'), [
        path.join(await gitDirOf(submodule), 'rebase-merge'),
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a submodule is in the middle of a bisect',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const submodule = path.join(fixture.worktree, 'A')
      await git(submodule, ['bisect', 'start'])

      await expectKept(fixture, inTheMiddleOf('A', 'a bisect'), [
        path.join(await gitDirOf(submodule), 'BISECT_START'),
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

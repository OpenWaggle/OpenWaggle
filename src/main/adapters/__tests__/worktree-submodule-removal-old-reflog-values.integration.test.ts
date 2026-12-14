import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  gitDaysAgo,
  UNPUSHED,
  worktreeWithA,
} from './worktree-submodule-removal-origin.test-support'
import { expectKept, type RemovalFixture } from './worktree-submodule-removal.test-support'

const MADE_DAYS_AGO = 35
const LEFT_DAYS_AGO = 25

/*
 * Review round 8 of #610 (A-P1). A commit the person made and left is kept by Git while a reflog
 * entry names it, as its old value too: `git gc` expires the entry that made it after 30 days, and
 * keeps the one that left it. Round 7 counted only the new values of HEAD's and the branches'
 * reflogs, so such a commit was taken for one the remote sent, and deleted with the worktree.
 */
describe('removing a worktree whose submodule holds a commit only an old reflog value names', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it.each([
    ['detached', false],
    ['on a branch it was reset off', true],
  ])(
    'keeps it when the commit was made %s',
    async (_shape, onBranch) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      if (onBranch) await git(submodule, ['switch', '--quiet', 'main'])
      await fs.writeFile(path.join(submodule, 'lib.txt'), 'my work\n')
      await gitDaysAgo(submodule, MADE_DAYS_AGO, ['commit', '--quiet', '--all', '-m', 'my work'])
      const mine = await git(submodule, ['rev-parse', 'HEAD'])
      if (onBranch) {
        await gitDaysAgo(submodule, LEFT_DAYS_AGO, ['reset', '--quiet', '--hard', 'origin/main'])
      }
      await gitDaysAgo(submodule, LEFT_DAYS_AGO, ['checkout', '--quiet', '--detach', 'origin/main'])
      await git(submodule, ['gc', '--quiet'])
      // No new value names it any more; an old value does, and Git keeps it.
      const newValues = await git(submodule, ['log', '--walk-reflogs', '--format=%H', '--all'])
      expect(newValues.split('\n')).not.toContain(mine)
      await expect(git(submodule, ['cat-file', '-t', mine])).resolves.toBe('commit')
      await expect(
        git(submodule, ['rev-list', '--all', '--reflog', '--not', '--remotes']),
      ).resolves.toBe(mine)

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, it } from 'vitest'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import { repositoryWithNestedSubmodules } from './workspace-handoff-submodule-nested.test-support'
import {
  expectKept,
  FROM_A_FOLDER,
  gitDirOf,
  type RemovalFixture,
  submodulesViaNetwork,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const ownWorktrees = (name: string) =>
  `Submodule ${name} has worktrees of its own. Remove them, or force-remove to discard them.`

/*
 * Review round 6 of #610 (A-P0). A clean checked-out submodule's repository can have worktrees of
 * its own (`git worktree add` in the submodule). Git keeps each one's index, HEAD and submodule
 * repositories under `<worktree Git dir>/modules/A/worktrees/`, which the forced removal deleted
 * with the worktree: staged work, and a nested submodule's unpushed branch, were lost.
 */
describe('removing a worktree whose submodule has worktrees of its own', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it while a worktree of the submodule outside it holds staged work',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const other = path.join(fixture.temporaryRoot, 'A2')
      await git(path.join(fixture.worktree, 'A'), ['worktree', 'add', '--detach', other, 'HEAD'])
      await fs.writeFile(path.join(other, 'lib.txt'), 'staged\n')
      await git(other, ['add', 'lib.txt'])
      const held = path.join(await gitDirOf(other), 'index')

      await expectKept(fixture, ownWorktrees('A'), [held])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "keeps it while a nested submodule of the submodule's own worktree has an unpushed branch",
    async () => {
      const { temporaryRoot, repository } = await repositoryWithNestedSubmodules()
      const worktree = path.join(temporaryRoot, 'worktree')
      await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
      fixture = { temporaryRoot, repository, worktree }
      const other = path.join(temporaryRoot, 'lib2')
      await git(path.join(worktree, 'lib'), ['worktree', 'add', '--detach', other, 'HEAD'])
      await git(other, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
      await submodulesViaNetwork(worktree, temporaryRoot)
      await submodulesViaNetwork(other, temporaryRoot)
      const nested = path.join(other, 'deep')
      await git(nested, ['switch', '--quiet', '-c', 'mywork'])
      await fs.writeFile(path.join(nested, 'deep.txt'), 'mine\n')
      await gitAsTester(nested, ['commit', '--quiet', '--all', '-m', 'mine'])
      const held = path.join(await gitDirOf(nested), 'refs', 'heads', 'mywork')

      await expectKept(fixture, ownWorktrees('lib'), [held])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

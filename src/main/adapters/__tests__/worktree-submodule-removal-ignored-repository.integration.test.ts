import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  expectKept,
  FROM_A_FOLDER,
  gitDirOf,
  originRepository,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const ignoredRepository = (name: string) =>
  `Ignored folder ${name} holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.`

/*
 * Review round 6 of #610 (A-P1). A submodule whose repository is inside its folder (`A/.git`) is
 * left behind by a switch to a commit without it, and when that commit ignores `A/` it is in
 * neither the index nor a `modules` folder: the forced removal of a worktree with another
 * submodule deleted its repository, an unpushed commit and an edit. Git lists no ignored folder,
 * so removal now looks for a `.git` in each one, in the worktree and in each submodule.
 */
describe('removing a worktree with a repository in an ignored folder', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it while a submodule left by a switch, in a folder now ignored, holds its own commit',
    async () => {
      fixture = await worktreeWithSubmodules('B')
      const { temporaryRoot, repository, worktree } = fixture
      const origin = await originRepository(temporaryRoot, 'A')
      const left = path.join(worktree, 'A')
      await git(worktree, ['clone', '--quiet', origin, 'A'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', origin, 'A'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'add A'])
      await fs.writeFile(path.join(repository, '.gitignore'), 'A/\n')
      await git(repository, ['add', '.gitignore'])
      await gitAsTester(repository, ['commit', '--quiet', '-m', 'ignore A'])
      await fs.writeFile(path.join(left, 'lib.txt'), 'committed\n')
      await gitAsTester(left, ['commit', '--quiet', '--all', '-m', 'mine'])
      await fs.writeFile(path.join(left, 'lib.txt'), 'edited\n')
      await git(worktree, ['switch', '--quiet', '--detach', 'main'])
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(fixture, ignoredRepository('A'), [path.join(left, '.git', 'HEAD')])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a clean submodule ignores a folder of its own that holds a repository',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const submodule = path.join(fixture.worktree, 'A')
      const origin = await originRepository(fixture.temporaryRoot, 'N')
      await git(submodule, ['clone', '--quiet', origin, 'N'])
      await gitAsTester(path.join(submodule, 'N'), ['commit', '--allow-empty', '-qm', 'mine'])
      await fs.appendFile(path.join(await gitDirOf(submodule), 'info', 'exclude'), 'N/\n')

      await expectKept(fixture, ignoredRepository('A/N'), [path.join(submodule, 'N', '.git')])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "keeps it while a moved submodule's old folder, now ignored, holds its checkout and an edit",
    async () => {
      fixture = await worktreeWithSubmodules('lib')
      const { repository, worktree } = fixture
      await git(repository, ['mv', 'lib', 'vendor-lib'])
      await fs.writeFile(path.join(repository, '.gitignore'), 'lib/\n')
      await git(repository, ['add', '--all'])
      await gitAsTester(repository, ['commit', '--quiet', '-m', 'move lib'])
      const edited = path.join(worktree, 'lib', 'lib.txt')
      await fs.writeFile(edited, 'mine\n')
      await git(worktree, ['merge', '--quiet', '--ff-only', 'main'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--quiet', '--init'])

      await expectKept(fixture, ignoredRepository('lib'), [edited])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

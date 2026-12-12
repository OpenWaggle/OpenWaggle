import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  expectKept,
  FROM_A_FOLDER,
  originRepository,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const trackedRepository = (name: string) =>
  `Folder ${name} holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.`

/** A repository with one commit of its own in `folder`, a folder whose files are tracked. */
async function repositoryIn(folder: string) {
  await git(folder, ['init', '--quiet', '-b', 'main'])
  await git(folder, ['add', '.'])
  await gitAsTester(folder, ['commit', '--quiet', '-m', 'inner history'])
}

/*
 * Review round 7 of #610 (A-P0). A repository in a folder whose files the checkout tracks reads
 * clean in `git status`, which lists the tracked files and nothing of the repository: a submodule
 * the project turned into plain files, after the person follows Git's advice to move the file in
 * the way, or `git init` in a tracked folder. Git refuses a worktree with another submodule; the
 * forced removal deleted the repository with its branches and stash. Removal now looks for a
 * `.git` in each folder an index tracks files in, in the worktree and in each submodule.
 */
describe('removing a worktree with a repository in a folder it tracks', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it while a submodule the project turned into files holds a branch and a stash',
    async () => {
      fixture = await worktreeWithSubmodules('B')
      const { temporaryRoot, repository, worktree } = fixture
      const origin = await originRepository(temporaryRoot, 'lib')
      const lib = path.join(worktree, 'lib')
      await git(worktree, ['clone', '--quiet', origin, 'lib'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', origin, 'lib'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'add lib'])
      await git(lib, ['switch', '--quiet', '-c', 'mywork'])
      await fs.writeFile(path.join(lib, 'lib.txt'), 'mine\n')
      await gitAsTester(lib, ['commit', '--quiet', '--all', '-m', 'mine, never pushed'])
      await git(lib, ['switch', '--quiet', '--detach', 'origin/main'])
      await fs.writeFile(path.join(lib, 'lib.txt'), 'stashed\n')
      await gitAsTester(lib, ['stash', '--quiet'])
      // The project vendors lib as plain files on main.
      await git(repository, ['merge', '--quiet', '--ff-only', 'other'])
      await git(repository, ['rm', '--quiet', '--cached', 'lib'])
      await git(repository, ['config', '-f', '.gitmodules', '--remove-section', 'submodule.lib'])
      await fs.rm(path.join(repository, 'lib'), { recursive: true, force: true })
      await fs.mkdir(path.join(repository, 'lib'))
      await fs.writeFile(path.join(repository, 'lib', 'lib.txt'), 'one\n')
      await git(repository, ['add', '--all'])
      await gitAsTester(repository, ['commit', '--quiet', '-m', 'vendor lib as files'])
      // Git refuses to overwrite lib/lib.txt; the person moves it away, as Git says, and merges.
      await fs.rm(path.join(lib, 'lib.txt'))
      await gitAsTester(worktree, ['merge', '--quiet', '--ff-only', 'main'])
      await expect(git(worktree, ['ls-files', 'lib'])).resolves.toBe('lib/lib.txt')
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(fixture, trackedRepository('lib'), [
        path.join(lib, '.git', 'refs', 'heads', 'mywork'),
        path.join(lib, '.git', 'refs', 'stash'),
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a folder the worktree tracks is a repository of its own',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { worktree } = fixture
      const pkg = path.join(worktree, 'pkg', 'inner')
      await fs.mkdir(pkg, { recursive: true })
      await fs.writeFile(path.join(pkg, 'p.txt'), 'p\n')
      await git(worktree, ['add', 'pkg'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'pkg'])
      await repositoryIn(pkg)
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(fixture, trackedRepository('pkg/inner'), [path.join(pkg, '.git', 'HEAD')])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a folder a submodule tracks is a repository of its own',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const submodule = path.join(fixture.worktree, 'A')
      const pkg = path.join(submodule, 'pkg')
      await fs.mkdir(pkg)
      await fs.writeFile(path.join(pkg, 'p.txt'), 'p\n')
      await git(submodule, ['add', 'pkg'])
      await gitAsTester(submodule, ['commit', '--quiet', '-m', 'pkg'])
      await git(fixture.worktree, ['add', 'A'])
      await gitAsTester(fixture.worktree, ['commit', '--quiet', '-m', 'A with pkg'])
      await repositoryIn(pkg)
      await expect(git(submodule, ['status', '--porcelain'])).resolves.toBe('')
      await expect(git(fixture.worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(fixture, trackedRepository('A/pkg'), [path.join(pkg, '.git', 'HEAD')])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

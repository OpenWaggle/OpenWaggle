import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pruneSessionWorktree } from '../../services/git/session-worktree-prune'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import { submodulesViaNetwork } from './worktree-submodule-removal.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const LOCK_ONLY = { force: true, lockOnly: true }
const notCheckedOut = (name: string) =>
  `Submodule ${name} is no longer checked out. Check it out, or force-remove to discard it.`

/*
 * Review round 5 of #610 (A-P0). Removal read the repositories under the worktree's own
 * `modules` folder for commits of their own, and forced Git when it found none. Two cases still
 * lost work:
 * - A checkout of a commit without the submodule leaves its folder, with its edits, and its
 *   repository. A project that ignores the folder shows nothing, and removal deleted the edits.
 * - A submodule whose repository is inside its own folder (`A/.git`) keeps its own submodules'
 *   repositories in `A/.git/modules`, which removal did not read: a branch there was deleted.
 * Removal now forces Git only when every repository it deletes is a checked-out submodule found
 * clean, as Git refuses unless forced.
 */
describe('removing a worktree whose submodule repositories are left behind', () => {
  let temporaryRoot = ''
  let repository = ''
  let worktree = ''
  const inWorktree = (...names: string[]) => path.join(worktree, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    worktree = path.join(temporaryRoot, 'worktree')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const exists = (target: string) =>
    fs.stat(target).then(
      () => true,
      () => false,
    )

  const prune = () =>
    pruneSessionWorktree(
      { sessionId: 'session-1', projectPath: repository, worktreePath: worktree, reason: 'delete' },
      {
        listWorktreeRefs: () =>
          Promise.resolve([{ sessionId: 'session-1', worktreePath: worktree }]),
        clearWorktree: () => Promise.resolve(),
      },
    )

  /** Remove, a lock-only force, the checks before them, Settings and prune all keep it. */
  async function expectKept(name: string, held: string) {
    const sentence = notCheckedOut(name)
    for (const payload of [{}, LOCK_ONLY]) {
      const result = await removeGitWorktree(repository, { path: worktree, ...payload })
      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree', message: sentence })
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree, ...payload })
      expect(validated.message).toBe(sentence)
    }
    await expect(submoduleRemovalRefusal(worktree)).resolves.toBe(sentence)
    await expect(prune()).resolves.toMatchObject({ status: 'retained' })
    await expect(exists(held)).resolves.toBe(true)
    // The person can still discard it.
    await expect(
      removeGitWorktree(repository, { path: worktree, force: true }),
    ).resolves.toMatchObject({ ok: true })
    await expect(exists(worktree)).resolves.toBe(false)
  }

  it(
    'keeps it while a submodule a merge dropped still holds edits in an ignored folder',
    async () => {
      await addSubmodule({ temporaryRoot, repository }, 'lib')
      await git(repository, ['worktree', 'add', '--quiet', '-b', 'other', worktree, 'HEAD'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--quiet', '--init'])
      await submodulesViaNetwork(worktree, temporaryRoot)
      // main drops the submodule and ignores its folder.
      await git(repository, ['rm', '--quiet', 'lib'])
      await fs.writeFile(path.join(repository, '.gitignore'), 'lib/\n')
      await git(repository, ['add', '.gitignore'])
      await gitAsTester(repository, ['commit', '--quiet', '-m', 'drop lib'])
      const edited = inWorktree('lib', 'lib.txt')
      await fs.writeFile(edited, 'mine\n')
      await git(worktree, ['merge', '--quiet', '--ff-only', 'main'])
      // Git left the folder with the edit, and the project shows nothing.
      await expect(fs.readFile(edited, 'utf8')).resolves.toBe('mine\n')
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept('lib', edited)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a submodule kept inside its folder holds a deinitialized one with a branch',
    async () => {
      const nested = path.join(temporaryRoot, 'n-origin')
      await git(temporaryRoot, ['init', '--quiet', '-b', 'main', nested])
      await fs.writeFile(path.join(nested, 'n.txt'), 'one\n')
      await git(nested, ['add', '.'])
      await gitAsTester(nested, ['commit', '--quiet', '-m', 'one'])
      const outer = path.join(temporaryRoot, 'a-origin')
      await git(temporaryRoot, ['init', '--quiet', '-b', 'main', outer])
      await git(outer, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', nested, 'N'])
      await gitAsTester(outer, ['commit', '--quiet', '-m', 'add N'])
      await git(repository, ['worktree', 'add', '--quiet', '-b', 'other', worktree, 'HEAD'])
      // A is cloned into the worktree, so its repository is its own `A/.git` folder.
      await git(worktree, [...FROM_A_FOLDER, 'clone', '--quiet', outer, 'A'])
      await git(inWorktree('A'), [...FROM_A_FOLDER, 'submodule', 'update', '--quiet', '--init'])
      await git(worktree, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', outer, 'A'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'add A'])
      await submodulesViaNetwork(worktree, temporaryRoot)
      const held = path.join(inWorktree('A'), '.git', 'modules', 'N')
      const was = await git(inWorktree('A', 'N'), ['rev-parse', 'HEAD'])
      await git(inWorktree('A', 'N'), ['switch', '--quiet', '-c', 'mywork'])
      await fs.writeFile(inWorktree('A', 'N', 'n.txt'), 'mine\n')
      await gitAsTester(inWorktree('A', 'N'), ['commit', '--quiet', '--all', '-m', 'mine'])
      await git(inWorktree('A', 'N'), ['switch', '--quiet', '--detach', was])
      await git(inWorktree('A'), ['submodule', 'deinit', '--quiet', 'N'])
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept('A/N', held)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

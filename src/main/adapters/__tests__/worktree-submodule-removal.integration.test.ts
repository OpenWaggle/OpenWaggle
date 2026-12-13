import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pruneSessionWorktree } from '../../services/git/session-worktree-prune'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import { submodulesViaNetwork } from './worktree-submodule-removal.test-support'

const UNPUSHED = "Submodule lib has commits that are not on its remote's branches"
const UNCOMMITTED = 'Worktree has uncommitted changes.'
const IN_SUBMODULE = 'Submodule lib has uncommitted changes.'

/*
 * `git worktree remove` refuses every worktree that has a submodule checked out, so a Session
 * worktree a handoff carried a submodule into could never be removed. Removal now makes Git's
 * checks itself, also inside each submodule, and only then forces Git.
 */
describe('removing a worktree that has a submodule checked out', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let worktree = ''
  const lib = (...names: string[]) => path.join(worktree, 'lib', ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    worktree = path.join(temporaryRoot, 'worktree')
    await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
    // The test's own setup may clone from a folder.
    await git(worktree, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
    await submodulesViaNetwork(worktree, temporaryRoot)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const exists = (target: string) =>
    fs.stat(target).then(
      () => true,
      () => false,
    )
  const remove = (payload: { force?: boolean; lockOnly?: boolean } = {}) =>
    removeGitWorktree(repository, { path: worktree, ...payload })
  const listed = async () =>
    (await git(repository, ['worktree', 'list', '--porcelain'])).includes(worktree)

  /** A commit of the submodule that the project's own commit names and no remote has. */
  async function commitSubmoduleAndProject() {
    const commit = await commitInSubmodule(lib(), 'mine\n')
    await git(worktree, ['commit', '--all', '-m', 'move lib'])
    return commit
  }

  it(
    'removes it when neither it nor the submodule holds anything of its own',
    async () => {
      const result = await remove()

      expect(result).toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
      await expect(listed()).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The sentence names the submodule when the work is only there, and the worktree when the
  // project has a change of its own, such as the commit it records for the submodule.
  it.each([
    ['an untracked file', () => fs.writeFile(lib('untracked.txt'), 'mine\n'), IN_SUBMODULE],
    ['a modified file', () => fs.writeFile(lib('lib.txt'), 'mine\n'), IN_SUBMODULE],
    [
      'a commit the project has not staged',
      async () => void (await commitInSubmodule(lib(), 'mine\n')),
      UNCOMMITTED,
    ],
    [
      'a modified file, and the project a file of its own',
      async () => {
        await fs.writeFile(lib('lib.txt'), 'mine\n')
        await fs.writeFile(path.join(worktree, 'own.txt'), 'mine\n')
      },
      UNCOMMITTED,
    ],
  ])(
    'keeps it when the submodule holds %s',
    async (_work, change, sentence) => {
      await change()

      const result = await remove()

      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
      expect(result.message).toContain(sentence)
      await expect(exists(lib('lib.txt'))).resolves.toBe(true)
      await expect(listed()).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git's own check reads a submodule whatever diff.ignoreSubmodules says, and so does this one.
  it(
    'keeps it for a lock-only force when diff.ignoreSubmodules hides the submodule',
    async () => {
      await git(repository, ['config', 'diff.ignoreSubmodules', 'all'])
      await fs.writeFile(lib('untracked.txt'), 'mine\n')

      const result = await remove({ force: true, lockOnly: true })

      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
      await expect(fs.readFile(lib('untracked.txt'), 'utf8')).resolves.toBe('mine\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Nothing is uncommitted, but the commit lives only in the repository removal deletes.
  it(
    'keeps it while the submodule holds a commit that is not on its remote, then removes it',
    async () => {
      const commit = await commitSubmoduleAndProject()

      for (const payload of [{}, { force: true, lockOnly: true }]) {
        const result = await remove(payload)
        expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
        expect(result.message).toContain(UNPUSHED)
      }
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree })
      expect(validated.message).toContain(UNPUSHED)
      await expect(git(lib(), ['rev-parse', 'HEAD'])).resolves.toBe(commit)

      await git(lib(), ['push', '--quiet', 'origin', 'HEAD:refs/heads/pushed'])

      await expect(
        validateGitWorktreeRemoval(repository, { path: worktree }),
      ).resolves.toMatchObject({
        ok: true,
      })
      await expect(remove()).resolves.toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes it with its unpushed commit when the person forces the removal',
    async () => {
      await commitSubmoduleAndProject()

      await expect(remove({ force: true })).resolves.toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a locked one, which one --force does not override',
    async () => {
      await git(repository, ['worktree', 'lock', worktree])

      const result = await remove()

      expect(result.ok).toBe(false)
      expect(result.message).toContain('locked')
      await expect(exists(lib('lib.txt'))).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  describe('made by a handoff that carried the submodule', () => {
    const prune = (target: string) =>
      pruneSessionWorktree(
        { sessionId: 'session-1', projectPath: repository, worktreePath: target, reason: 'delete' },
        {
          listWorktreeRefs: () =>
            Promise.resolve([{ sessionId: 'session-1', worktreePath: target }]),
          clearWorktree: () => Promise.resolve(),
        },
      )

    it(
      'is kept when its Session is deleted while the carried edits are uncommitted',
      async () => {
        await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        await expect(prune(target)).resolves.toEqual({
          status: 'retained',
          reason: 'worktree-removal-refused',
        })
        await expect(fs.readFile(path.join(target, 'lib', 'lib.txt'), 'utf8')).resolves.toBe(
          'edited\n',
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'is removed when its Session is deleted once the carried work is committed and pushed',
      async () => {
        await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
        const target = await handOffToNewWorktree({ temporaryRoot, repository })
        await submodulesViaNetwork(target, temporaryRoot)
        const carried = path.join(target, 'lib')
        await commitInSubmodule(carried, 'edited\n')
        await git(target, ['commit', '--all', '-m', 'move lib'])
        await expect(prune(target)).resolves.toMatchObject({ status: 'retained' })

        await git(carried, ['push', '--quiet', 'origin', 'HEAD:refs/heads/pushed'])

        await expect(prune(target)).resolves.toEqual({ status: 'ready-for-deletion' })
        await expect(exists(target)).resolves.toBe(false)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})

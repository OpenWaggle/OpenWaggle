import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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
import { repositoryWithNestedSubmodules } from './workspace-handoff-submodule-nested.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const LOCK_ONLY = { force: true, lockOnly: true }

const stashed = (name: string) =>
  `Submodule ${name} is no longer checked out, and its repository has stashed changes.`
const unpushed = (name: string) =>
  `Submodule ${name} is no longer checked out, and its repository has commits that are not on its remote.`

/*
 * Review round 4 of #610 (B-P0). Removal forces Git past its refusal of a worktree with a
 * submodule once its checks pass, and the checks read only the submodules checked out. But Git
 * also refuses for any repository under `<worktree Git dir>/modules`, which is deleted with the
 * worktree: a submodule's repository stays there after `git submodule deinit`, after `git rm`,
 * and in a checkout of a commit without it. Its stash, branches and reflog were deleted without a
 * prompt. Removal now checks every repository there, checked out or not.
 */
describe('removing a worktree with a submodule repository that is no longer checked out', () => {
  let temporaryRoot = ''
  let repository = ''
  let worktree = ''
  const inWorktree = (...names: string[]) => path.join(worktree, ...names)

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A worktree with submodules A and B checked out. */
  async function worktreeWithTwoSubmodules() {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await addSubmodule({ temporaryRoot, repository }, 'A')
    await addSubmodule({ temporaryRoot, repository }, 'B')
    await checkOutWorktree()
  }

  async function checkOutWorktree() {
    worktree = path.join(temporaryRoot, 'worktree')
    await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
    await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
  }

  const exists = (target: string) =>
    fs.stat(target).then(
      () => true,
      () => false,
    )
  const repositoryOf = (checkout: string) => git(checkout, ['rev-parse', '--absolute-git-dir'])

  async function stash(checkout: string, file: string) {
    await fs.writeFile(path.join(checkout, file), 'mine\n')
    await gitAsTester(checkout, ['stash', '--quiet'])
  }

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
  async function expectKept(sentence: string, held: string, payloads: object[]) {
    for (const payload of payloads) {
      const result = await removeGitWorktree(repository, { path: worktree, ...payload })
      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
      expect(result.message).toContain(sentence)
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree, ...payload })
      expect(validated.message).toContain(sentence)
    }
    await expect(submoduleRemovalRefusal(worktree)).resolves.toContain(sentence)
    await expect(prune()).resolves.toMatchObject({ status: 'retained' })
    await expect(exists(held)).resolves.toBe(true)
    await expect(exists(worktree)).resolves.toBe(true)
  }

  it(
    'keeps it while a deinitialized submodule holds a stash, beside a clean one checked out',
    async () => {
      await worktreeWithTwoSubmodules()
      const held = await repositoryOf(inWorktree('B'))
      await stash(inWorktree('B'), 'lib.txt')
      await git(worktree, ['submodule', 'deinit', '--quiet', 'B'])

      await expectKept(stashed('B'), held, [{}, LOCK_ONLY])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a submodule removed by a commit holds an unpushed branch',
    async () => {
      await worktreeWithTwoSubmodules()
      const held = await repositoryOf(inWorktree('B'))
      const was = await git(inWorktree('B'), ['rev-parse', 'HEAD'])
      await git(inWorktree('B'), ['switch', '--quiet', '-c', 'mywork'])
      await fs.writeFile(inWorktree('B', 'lib.txt'), 'mine\n')
      await gitAsTester(inWorktree('B'), ['commit', '--quiet', '--all', '-m', 'mine'])
      await git(inWorktree('B'), ['switch', '--quiet', '--detach', was])
      await git(worktree, ['rm', '--quiet', 'B'])
      await gitAsTester(worktree, ['commit', '--quiet', '-m', 'remove B'])

      await expectKept(unpushed('B'), held, [{}, LOCK_ONLY])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a nested submodule deinitialized in its parent holds a stash',
    async () => {
      ;({ temporaryRoot, repository } = await repositoryWithNestedSubmodules())
      await checkOutWorktree()
      const held = await repositoryOf(inWorktree('lib', 'deep'))
      await stash(inWorktree('lib', 'deep'), 'deep.txt')
      await git(inWorktree('lib'), ['submodule', 'deinit', '--quiet', '--force', 'deep'])

      await expectKept(stashed('lib/deep'), held, [{}, LOCK_ONLY])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a locked one with no submodule checked out from a lock-only force',
    async () => {
      await worktreeWithTwoSubmodules()
      const held = await repositoryOf(inWorktree('A'))
      await stash(inWorktree('A'), 'lib.txt')
      await git(worktree, ['submodule', 'deinit', '--quiet', '--all'])
      await git(repository, ['worktree', 'lock', worktree])

      const result = await removeGitWorktree(repository, { path: worktree, ...LOCK_ONLY })

      expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
      expect(result.message).toContain(stashed('A'))
      const validated = await validateGitWorktreeRemoval(repository, {
        path: worktree,
        ...LOCK_ONLY,
      })
      expect(validated.message).toContain(stashed('A'))
      await expect(exists(held)).resolves.toBe(true)
      await expect(exists(worktree)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    ['beside one checked out', ['B']],
    ['with none checked out', ['--all']],
  ])(
    'removes it when the repositories of submodules not checked out hold nothing, %s',
    async (_name, deinit) => {
      await worktreeWithTwoSubmodules()
      await git(worktree, ['submodule', 'deinit', '--quiet', ...deinit])

      await expect(submoduleRemovalRefusal(worktree)).resolves.toBeNull()
      await expect(prune()).resolves.toMatchObject({ status: 'ready-for-deletion' })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes a locked one whose submodules are not checked out and hold nothing, on a lock-only force',
    async () => {
      await worktreeWithTwoSubmodules()
      await git(worktree, ['submodule', 'deinit', '--quiet', '--all'])
      await git(repository, ['worktree', 'lock', worktree])

      await expect(
        removeGitWorktree(repository, { path: worktree, ...LOCK_ONLY }),
      ).resolves.toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /** Sets `core.worktree` of submodule B's repository to a folder that is not there. */
  async function pointAtMissingFolder(held: string) {
    const config = path.join(held, 'config')
    const missing = path.join(temporaryRoot, 'gone', 'B')
    await fs.appendFile(config, `[core]\n\tworktree = ${missing}\n`)
  }

  it(
    'reads a repository whose core.worktree names a folder that is gone',
    async () => {
      await worktreeWithTwoSubmodules()
      const held = await repositoryOf(inWorktree('B'))
      await git(worktree, ['submodule', 'deinit', '--quiet', 'B'])
      await pointAtMissingFolder(held)

      await expect(submoduleRemovalRefusal(worktree)).resolves.toBeNull()
      await expect(removeGitWorktree(repository, { path: worktree })).resolves.toMatchObject({
        ok: true,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it when a repository that is not checked out cannot be read',
    async () => {
      await worktreeWithTwoSubmodules()
      const held = await repositoryOf(inWorktree('B'))
      await git(worktree, ['submodule', 'deinit', '--quiet', 'B'])
      await fs.writeFile(path.join(held, 'HEAD'), 'not a ref\n')

      for (const payload of [{}, LOCK_ONLY]) {
        const result = await removeGitWorktree(repository, { path: worktree, ...payload })
        expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
        expect(result.message).toContain('Submodule B is no longer checked out')
      }
      await expect(exists(held)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

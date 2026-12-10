import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  assertWorkspaceMatchesHandoffSeed,
  captureWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  handOffToNewWorktree,
  openWaggleRefs,
  projectState,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
} from './workspace-handoff-git.test-support'

/** The three kinds of edit a checkout can hold: a modified, a staged and an untracked file. */
async function editInside(folder: string) {
  await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
  await fs.writeFile(path.join(folder, 'staged.txt'), 'staged\n')
  await git(folder, ['add', 'staged.txt'])
  await fs.writeFile(path.join(folder, 'untracked.txt'), 'untracked\n')
}

/*
 * A handoff used to refuse a submodule that moved or was added, and to drop edits inside one
 * without a word. It now checks the submodule out in the target, from the source's repository on
 * disk, and applies the submodule's own snapshot there.
 */
describe('a Workspace handoff that carries a submodule', () => {
  let temporaryRoot = ''
  let repository = ''
  let library = ''
  let folder = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ library, folder } = await addSubmodule({ temporaryRoot, repository }))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const handOff = () => handOffToNewWorktree({ temporaryRoot, repository })

  /** A worktree of the repository at its HEAD, as a person's other checkout. */
  async function existingCheckout(submodule: 'not checked out' | 'checked out') {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    if (submodule === 'checked out') {
      // The test's own setup may clone from a folder.
      await git(target, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
    }
    return target
  }

  async function handOffTo(target: string) {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'to-existing',
    })
    await applyWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      sourceHead: seed.sourceHead,
      snapshotRef: seed.snapshotRef,
    })
    return seed
  }

  const states: readonly (readonly [string, () => Promise<void>])[] = [
    [
      'a new commit of the submodule, staged',
      async () => {
        await commitInSubmodule(folder, 'two\n')
        await git(repository, ['add', 'lib'])
      },
    ],
    [
      'the submodule at another commit, not staged',
      async () => void (await commitInSubmodule(folder, 'two\n')),
    ],
    ['edits inside the submodule', () => editInside(folder)],
    [
      'a new commit, staged, with edits on top of it',
      async () => {
        await commitInSubmodule(folder, 'two\n')
        await git(repository, ['add', 'lib'])
        await editInside(folder)
      },
    ],
  ]

  it.each(states)(
    'gives a new worktree %s',
    async (_state, change) => {
      await change()
      const source = await projectState(repository)
      // The commits come from the source's submodule on disk: its origin cannot be read at all.
      await fs.rename(library, `${library}-unreachable`)

      const target = await handOff()

      await expect(projectState(target)).resolves.toEqual(source)
      await expect(projectState(repository)).resolves.toEqual(source)
      await expect(git(path.join(target, 'lib'), ['config', 'remote.origin.url'])).resolves.toBe(
        library,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each(states)(
    'gives a checkout that has the submodule checked out %s',
    async (_state, change) => {
      const target = await existingCheckout('checked out')
      await change()
      const source = await projectState(repository)

      await handOffTo(target)

      const carried = await projectState(target)
      expect(carried.status).toBe(source.status)
      expect(carried.submodule?.head).toBe(source.submodule?.head)
      expect(carried.submodule?.status).toBe(source.submodule?.status)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives a checkout whose submodule folder is empty the submodule with its edits',
    async () => {
      const target = await existingCheckout('not checked out')
      await commitInSubmodule(folder, 'two\n')
      await editInside(folder)
      const source = await projectState(repository)

      await handOffTo(target)

      await expect(projectState(target)).resolves.toEqual(source)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives a new worktree a submodule that was added and staged, with a file edited in it',
    async () => {
      const added = path.join(temporaryRoot, 'added-origin')
      await git(temporaryRoot, ['init', '-b', 'main', added])
      await fs.writeFile(path.join(added, 'added.txt'), 'one\n')
      await git(added, ['add', '.'])
      await gitAsTester(added, ['commit', '-m', 'one'])
      await stageSubmodule(repository, added, 'vendor/added')
      await fs.writeFile(at('vendor', 'added', 'added.txt'), 'edited\n')
      const source = await projectState(repository, 'vendor/added')

      const target = await handOff()

      await expect(projectState(target, 'vendor/added')).resolves.toEqual(source)
      await expect(
        fs.readFile(path.join(target, 'vendor', 'added', 'added.txt'), 'utf8'),
      ).resolves.toBe('edited\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives a new worktree the removal of a submodule',
    async () => {
      await git(repository, ['rm', '--quiet', 'lib'])
      const source = await projectState(repository)
      expect(source.status).toBe('M  .gitmodules\nD  lib')

      const target = await handOff()

      await expect(projectState(target)).resolves.toEqual(source)
      await expect(fs.stat(path.join(target, 'lib'))).rejects.toMatchObject({ code: 'ENOENT' })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives a new worktree a commit of the submodule that no branch holds any more',
    async () => {
      const unpushed = await commitInSubmodule(folder, 'two\n')
      await git(repository, ['add', 'lib'])
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'deferred',
      })
      // The source moves on before the worktree is made: only the snapshot still holds the commit.
      await git(folder, ['reset', '--hard', 'HEAD~1'])
      await git(folder, ['reflog', 'expire', '--expire=now', '--all'])
      await git(folder, ['gc', '--prune=now', '--quiet'])
      const target = path.join(temporaryRoot, 'deferred')
      const created = await createGitWorktree(repository, {
        path: target,
        branch: 'ow/deferred',
        baseRef: seed.sourceHead,
      })
      expect(created.ok).toBe(true)

      await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: seed.sourceHead,
        snapshotRef: seed.snapshotRef,
      })

      await expect(git(path.join(target, 'lib'), ['rev-parse', 'HEAD'])).resolves.toBe(unpushed)
      await expect(fs.readFile(path.join(target, 'lib', 'lib.txt'), 'utf8')).resolves.toBe('two\n')
      // The source's submodule is the person's: no worktree of it was made, and no ref is left.
      await expect(git(folder, ['worktree', 'list', '--porcelain'])).resolves.not.toContain(target)
      await releaseWorkspaceHandoffSeed(repository, seed.snapshotRef)
      await expect(openWaggleRefs(folder)).resolves.toBe('')
      await expect(openWaggleRefs(path.join(target, 'lib'))).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'applies a handoff a second time without changing the target',
    async () => {
      await editInside(folder)
      const source = await projectState(repository)
      const target = await existingCheckout('not checked out')
      const seed = await handOffTo(target)

      await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: seed.sourceHead,
        snapshotRef: seed.snapshotRef,
      })

      await expect(projectState(target)).resolves.toEqual(source)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The project's trees do not change when a file inside a submodule does.
  it(
    'sees that a file inside a submodule of the source changed after the capture',
    async () => {
      await editInside(folder)
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'admitted',
      })
      const check = () =>
        assertWorkspaceMatchesHandoffSeed({
          projectPath: repository,
          workingPath: repository,
          snapshotRef: seed.snapshotRef,
        })
      await expect(check()).resolves.toBeUndefined()

      await fs.writeFile(path.join(folder, 'untracked.txt'), 'changed since\n')

      await expect(check()).rejects.toThrow('Source Workspace changed after handoff admission.')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

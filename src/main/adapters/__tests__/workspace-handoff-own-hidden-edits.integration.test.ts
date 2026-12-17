import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { git, REAL_GIT_TEST_TIMEOUT_MS, statusOf } from './workspace-handoff-git.test-support'
import { recordIn } from './workspace-handoff-interrupted-apply.test-support'
import {
  existingCheckout,
  repositoryWithLibrary,
} from './workspace-handoff-submodule-hidden.test-support'

const FLAGS = ['--assume-unchanged', '--skip-worktree']
const OF_THE_TARGET = 'edited in the target, and Git is not to look\n'
const OF_THE_SOURCE = 'edited in the source, and Git is not to look\n'

/*
 * A target can hold an edit of its own in a file marked assume-unchanged or skip-worktree. No
 * status shows it, and a handoff gives the target the source's marks: the edit showed once the
 * mark was off, and the handoff was refused by its check after a whole apply and taken back. Or,
 * where the source marks the file too, the target kept an edit the source does not have. The
 * handoff now reads the target's marked files first, and refuses such a file by name before it
 * writes anything.
 */
describe('a Workspace handoff into a target that hides an edit of its own', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let lib = ''

  /** The source has an edited file of the project's and one of the submodule `lib`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    target = await existingCheckout(temporaryRoot, repository)
    lib = path.join(target, 'lib')
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
    await fs.writeFile(path.join(folder, 'lib.txt'), 'edited in the source\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function handOff() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'own-hidden',
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  /** The files the handoff would write, by what the disk says of each: a write changes it. */
  async function filesTheHandoffWrites() {
    const files = [path.join(target, 'src', 'e.txt'), path.join(lib, 'lib.txt')]
    return Promise.all(
      files.map(async (file) => {
        const { ino, mtimeMs, size } = await fs.stat(file)
        return { file, ino, mtimeMs, size }
      }),
    )
  }

  async function marksOf(checkout: string) {
    return git(checkout, ['ls-files', '-v'])
  }

  async function projectRefusal(file: string) {
    return `File ${file} has changes in the target Workspace (${await workspaceFolderName(target)}) that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard them there first.`
  }

  async function submoduleRefusal(file: string) {
    return `Submodule lib in the target Workspace (${await workspaceFolderName(target)}) has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard the changes to ${file} there first.`
  }

  it.each(FLAGS)(
    'refuses, before it writes anything, an edit under %s in a file of the project',
    async (flag) => {
      await git(target, ['update-index', flag, 'old.txt'])
      await fs.writeFile(path.join(target, 'old.txt'), OF_THE_TARGET)
      const [written, marks] = [await filesTheHandoffWrites(), await marksOf(target)]

      await expect(handOff()).rejects.toThrow(await projectRefusal('old.txt'))

      await expect(filesTheHandoffWrites()).resolves.toEqual(written)
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe(OF_THE_TARGET)
      await expect(marksOf(target)).resolves.toBe(marks)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each(FLAGS)(
    'refuses, before it writes anything, an edit under %s in a file of a submodule',
    async (flag) => {
      await git(lib, ['update-index', flag, 'local.txt'])
      await fs.writeFile(path.join(lib, 'local.txt'), OF_THE_TARGET)
      const [written, marks] = [await filesTheHandoffWrites(), await marksOf(lib)]

      const refused = await handOff().catch((error: unknown) => error)

      expect(refused).toMatchObject({
        name: 'WorkspaceHandoffSubmoduleRefusal',
        submodule: 'lib',
        reason: 'target-has-own-hidden-edit',
        message: await submoduleRefusal('local.txt'),
      })
      await expect(filesTheHandoffWrites()).resolves.toEqual(written)
      await expect(fs.readFile(path.join(lib, 'local.txt'), 'utf8')).resolves.toBe(OF_THE_TARGET)
      await expect(marksOf(lib)).resolves.toBe(marks)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The source marks the same file and does not edit it: the target's edit stayed out of sight.
  it(
    'refuses an edit in a file the source marks too and has not edited',
    async () => {
      await git(repository, ['update-index', '--assume-unchanged', 'old.txt'])
      await git(target, ['update-index', '--assume-unchanged', 'old.txt'])
      await fs.writeFile(path.join(target, 'old.txt'), OF_THE_TARGET)

      await expect(handOff()).rejects.toThrow(await projectRefusal('old.txt'))

      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe(OF_THE_TARGET)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses the same inside a submodule',
    async () => {
      await git(folder, ['update-index', '--assume-unchanged', 'local.txt'])
      await git(lib, ['update-index', '--assume-unchanged', 'local.txt'])
      await fs.writeFile(path.join(lib, 'local.txt'), OF_THE_TARGET)

      await expect(handOff()).rejects.toThrow(await submoduleRefusal('local.txt'))

      await expect(fs.readFile(path.join(lib, 'local.txt'), 'utf8')).resolves.toBe(OF_THE_TARGET)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The one hidden edit of a target that is no reason to refuse: the one the handoff brings.
  it(
    'hands off into a target that already hides the edits the source hides',
    async () => {
      for (const checkout of [repository, target]) {
        await git(checkout, ['update-index', '--assume-unchanged', 'old.txt'])
        await fs.writeFile(path.join(checkout, 'old.txt'), OF_THE_SOURCE)
        await git(path.join(checkout, 'lib'), ['update-index', '--skip-worktree', 'local.txt'])
        await fs.writeFile(path.join(checkout, 'lib', 'local.txt'), OF_THE_SOURCE)
      }

      await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
      await expect(fs.readFile(path.join(lib, 'lib.txt'), 'utf8')).resolves.toBe(
        'edited in the source\n',
      )
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe(OF_THE_SOURCE)
      await expect(fs.readFile(path.join(lib, 'local.txt'), 'utf8')).resolves.toBe(OF_THE_SOURCE)
      await expect(marksOf(target)).resolves.toBe(await marksOf(repository))
      await expect(marksOf(lib)).resolves.toBe(await marksOf(folder))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A mark alone hides nothing: the target gets the source's marks, as before.
  it(
    'hands off into a target that marks files it has not edited',
    async () => {
      await git(target, ['update-index', '--assume-unchanged', 'old.txt'])
      await git(lib, ['update-index', '--skip-worktree', 'local.txt'])

      await handOff()

      await expect(marksOf(target)).resolves.toBe(await marksOf(repository))
      await expect(marksOf(lib)).resolves.toBe(await marksOf(folder))
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

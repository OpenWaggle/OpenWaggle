import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import { recordIn } from './workspace-handoff-interrupted-apply.test-support'
import {
  COMMITTED,
  existingCheckout,
  repositoryWithLibrary,
} from './workspace-handoff-submodule-hidden.test-support'

const FLAGS = ['--assume-unchanged', '--skip-worktree']
const OF_THE_TARGET = 'edited in the target, and Git is not to look\n'
/** As long as `COMMITTED`, so the file's size says nothing. */
const OF_THE_SAME_SIZE = 'of a target.\n'
const LONG_AGO = new Date('2020-01-01T00:00:00Z')

/*
 * A handoff moves a submodule the target has checked out to the source's commit with
 * `git read-tree -m -u`. A file there that the target's person edited and marked assume-unchanged
 * or skip-worktree shows in no status, and Git tells it from its index by size and times alone
 * before it writes over it. The handoff reads such files itself and refuses, before its first
 * write, one the new commit changes.
 */
describe('a Workspace handoff that moves a submodule in which the target hides an edit', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let lib = ''

  /** The source's `lib` is one commit ahead, which changes `config.txt` and not `local.txt`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    target = await existingCheckout(temporaryRoot, repository)
    lib = path.join(target, 'lib')
    await fs.writeFile(path.join(folder, 'config.txt'), 'committed in the source\n')
    await gitAsTester(folder, ['commit', '--all', '-m', 'two'])
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function handOff() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'move-hidden',
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  async function refusal(file: string) {
    return `Submodule lib in the target Workspace (${await workspaceFolderName(target)}) has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings another commit of lib that changes that file. Commit or discard the changes to ${file} there first.`
  }

  async function expectTheTargetUntouched(file: string, edit = OF_THE_TARGET) {
    await expect(fs.readFile(path.join(lib, file), 'utf8')).resolves.toBe(edit)
    await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
    await expect(statusOf(target)).resolves.toBe('')
    await expect(recordIn(target)).resolves.toBe('')
  }

  it.each(FLAGS)(
    'refuses, before it writes anything, an edit under %s in a file the new commit changes',
    async (flag) => {
      await git(lib, ['update-index', flag, 'config.txt'])
      await fs.writeFile(path.join(lib, 'config.txt'), OF_THE_TARGET)

      const refused = await handOff().catch((error: unknown) => error)

      expect(refused).toMatchObject({
        name: 'WorkspaceHandoffSubmoduleRefusal',
        submodule: 'lib',
        reason: 'target-has-hidden-edit',
        message: await refusal('config.txt'),
      })
      await expectTheTargetUntouched('config.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Same size, same time, and a repository told not to trust the other time: Git sees no edit.
  it(
    'refuses an edit Git itself cannot tell from the file it has',
    async () => {
      expect(OF_THE_SAME_SIZE).toHaveLength(COMMITTED.length)
      await git(lib, ['config', 'core.trustctime', 'false'])
      const file = path.join(lib, 'config.txt')
      await fs.utimes(file, LONG_AGO, LONG_AGO)
      await git(lib, ['update-index', '--refresh'])
      await git(lib, ['update-index', '--assume-unchanged', 'config.txt'])
      await fs.writeFile(file, OF_THE_SAME_SIZE)
      await fs.utimes(file, LONG_AGO, LONG_AGO)

      await expect(handOff()).rejects.toThrow(await refusal('config.txt'))

      await expectTheTargetUntouched('config.txt', OF_THE_SAME_SIZE)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * The new commit leaves `local.txt` alone, so the move does not write it and this refusal is
   * not for it. The handoff is refused all the same, and also before its first write: the
   * target's file is not marked in the source, so the submodule could not read as the source's.
   */
  it.each(FLAGS)(
    'refuses an edit under %s in a file the new commit does not change by another sentence',
    async (flag) => {
      await git(lib, ['update-index', flag, 'local.txt'])
      await fs.writeFile(path.join(lib, 'local.txt'), OF_THE_TARGET)
      const marks = await git(lib, ['ls-files', '-v'])

      await expect(handOff()).rejects.toThrow(
        `Submodule lib in the target Workspace (${await workspaceFolderName(target)}) has changes in file local.txt that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard the changes to local.txt there first.`,
      )

      await expectTheTargetUntouched('local.txt')
      await expect(git(lib, ['ls-files', '-v'])).resolves.toBe(marks)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

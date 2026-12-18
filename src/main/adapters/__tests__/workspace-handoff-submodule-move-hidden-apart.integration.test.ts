import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run-git'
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
  existingCheckout,
  repositoryWithLibrary,
} from './workspace-handoff-submodule-hidden.test-support'

const OF_THE_TARGET = 'edited in the target, and Git is not to look\n'
const OF_BOTH = 'edited the same in both, and Git is not to look\n'

/*
 * A handoff refuses a target submodule's hidden edit in a file the handoff's commit changes. To
 * know which files those are it compared the two commits in the source's repository of the
 * submodule, which need not have the commit the target is at: a shallow one does not. It then
 * refused every hidden edit, by a sentence that said the commit changes the file. The commits
 * are now read from both repositories at once, so only an edit the move touches is refused so.
 */
describe('a Workspace handoff that moves a submodule whose source does not have the target’s commit', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let lib = ''

  /**
   * The source's `lib` is at a commit with no parent that changes `config.txt` and not
   * `local.txt`, and its repository has dropped the commit the target's `lib` is at.
   */
  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    target = await existingCheckout(temporaryRoot, repository)
    lib = path.join(target, 'lib')
    const targetCommit = await git(lib, ['rev-parse', 'HEAD'])
    await git(folder, ['checkout', '--orphan', 'apart'])
    await fs.writeFile(path.join(folder, 'config.txt'), 'committed in the source\n')
    await gitAsTester(folder, ['commit', '--all', '-m', 'two, with no parent'])
    await git(folder, ['branch', '-D', 'main'])
    await git(folder, ['remote', 'remove', 'origin'])
    await git(folder, ['reflog', 'expire', '--expire=now', '--all'])
    await git(folder, ['gc', '--prune=now', '--quiet'])
    const kept = await runGit(folder, ['cat-file', '-e', `${targetCommit}^{commit}`])
    expect(kept.code).not.toBe(0)
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function handOff() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'move-hidden-apart',
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  async function hide(checkout: string, file: string, content: string) {
    await git(checkout, ['update-index', '--assume-unchanged', file])
    await fs.writeFile(path.join(checkout, file), content)
  }

  async function expectTheTargetUntouched(file: string) {
    await expect(fs.readFile(path.join(lib, file), 'utf8')).resolves.toBe(OF_THE_TARGET)
    await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
    await expect(statusOf(target)).resolves.toBe('')
    await expect(recordIn(target)).resolves.toBe('')
  }

  it(
    'refuses an edit in a file the handoff’s commit changes, and says that',
    async () => {
      await hide(lib, 'config.txt', OF_THE_TARGET)

      await expect(handOff()).rejects.toMatchObject({
        reason: 'target-has-hidden-edit',
        message: `Submodule lib in the target Workspace (${await workspaceFolderName(target)}) has changes in file config.txt that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings another commit of lib that changes that file. Commit or discard the changes to config.txt there first.`,
      })

      await expectTheTargetUntouched('config.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses an edit in a file that commit does not change by the sentence for that',
    async () => {
      await hide(lib, 'local.txt', OF_THE_TARGET)

      await expect(handOff()).rejects.toMatchObject({
        reason: 'target-has-own-hidden-edit',
        message: `Submodule lib in the target Workspace (${await workspaceFolderName(target)}) has changes in file local.txt that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard the changes to local.txt there first.`,
      })

      await expectTheTargetUntouched('local.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The same hidden edit on both sides, in a file the move leaves alone: nothing is in the way.
  it(
    'hands off when the target already hides the edit the source hides in such a file',
    async () => {
      await hide(folder, 'local.txt', OF_BOTH)
      await hide(lib, 'local.txt', OF_BOTH)

      await handOff()

      await expect(git(lib, ['rev-parse', 'HEAD'])).resolves.toBe(
        await git(folder, ['rev-parse', 'HEAD']),
      )
      await expect(fs.readFile(path.join(lib, 'config.txt'), 'utf8')).resolves.toBe(
        'committed in the source\n',
      )
      await expect(fs.readFile(path.join(lib, 'local.txt'), 'utf8')).resolves.toBe(OF_BOTH)
      await expect(git(lib, ['ls-files', '-v'])).resolves.toBe(
        await git(folder, ['ls-files', '-v']),
      )
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

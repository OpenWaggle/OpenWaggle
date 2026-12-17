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
  existingCheckout,
  repositoryWithLibrary,
} from './workspace-handoff-submodule-hidden.test-support'

const LONG_AGO = new Date('2020-01-01T00:00:00Z')
const PROGRAM = 'openwaggle-no-such-program'

/*
 * Which filter a file goes through is said by attribute files, and a repository can keep one
 * for itself that no commit holds: `info/attributes` in its Git directory. A handoff judged a
 * carried submodule's files by the source's repository of it alone. A required filter with no
 * program that only the target's own `info/attributes` puts a file under was not seen, and Git
 * stopped in the middle of the carry. The target's is read as well.
 */
describe('a Workspace handoff into a submodule whose own attribute file names a filter', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let lib = ''

  /**
   * In the target, `lib`'s own `info/attributes` puts `lib.txt` under the filter "gone", which
   * its repository marks required and whose program is not installed. The source has neither.
   */
  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    target = await existingCheckout(temporaryRoot, repository)
    lib = path.join(target, 'lib')
    // Old files that the index knows as they are: Git does not read them again, so the filter
    // does not run for a file nobody writes.
    for (const name of ['lib.txt', 'config.txt', 'local.txt']) {
      await fs.utimes(path.join(lib, name), LONG_AGO, LONG_AGO)
    }
    await git(lib, ['update-index', '-q', '--refresh'])
    await git(lib, ['config', 'filter.gone.required', 'true'])
    await git(lib, ['config', 'filter.gone.smudge', PROGRAM])
    await git(lib, ['config', 'filter.gone.clean', PROGRAM])
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function putUnderTheFilter(file: string) {
    const gitDir = await git(lib, ['rev-parse', '--absolute-git-dir'])
    await fs.mkdir(path.join(gitDir, 'info'), { recursive: true })
    await fs.writeFile(path.join(gitDir, 'info', 'attributes'), `${file} filter=gone\n`)
  }

  async function handOff() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'target-attributes',
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  async function refusal() {
    return `Files in submodule lib of the target Workspace (${await workspaceFolderName(target)}) go through the "gone" filter, which is marked required, and its program, ${PROGRAM}, is not installed or not on the PATH. Install ${PROGRAM}, then hand the Workspace off again.`
  }

  async function expectTheTargetUntouched() {
    await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
    await expect(fs.readFile(path.join(lib, 'lib.txt'), 'utf8')).resolves.toBe('as committed\n')
    await expect(statusOf(target)).resolves.toBe('')
    await expect(recordIn(target)).resolves.toBe('')
  }

  it(
    'refuses, before it writes anything, an edited file the target’s own attributes put under it',
    async () => {
      await putUnderTheFilter('lib.txt')
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited in the source\n')

      await expect(handOff()).rejects.toThrow(await refusal())

      await expectTheTargetUntouched()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes anything, a file a new commit of the submodule changes',
    async () => {
      await putUnderTheFilter('lib.txt')
      await fs.writeFile(path.join(folder, 'lib.txt'), 'committed in the source\n')
      await gitAsTester(folder, ['commit', '--all', '-m', 'two'])

      await expect(handOff()).rejects.toThrow(await refusal())

      await expectTheTargetUntouched()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The filter is on a file the handoff does not write: Git never runs it.
  it(
    'hands off when the file under the filter is not one the handoff writes',
    async () => {
      await putUnderTheFilter('local.txt')
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited in the source\n')

      await handOff()

      await expect(fs.readFile(path.join(lib, 'lib.txt'), 'utf8')).resolves.toBe(
        'edited in the source\n',
      )
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('edited\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureWorkspaceHandoffSeed } from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const ODD_NAME = 'odd\nname.txt'

/*
 * A file whose name holds a line break, edited under assume-unchanged, cannot be carried, and
 * the capture refuses it. The sentence named the file from the top of the checkout it was read
 * in, and that checkout by its folder alone: for a file of a submodule, a path that is not the
 * one the person sees from their Workspace. It now names the file from the Workspace's top, and
 * the Workspace by its role and folder.
 */
describe('a file Git is told not to look at whose name holds a line break', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  /** The project and its submodule `lib` each hold such a file, in the source and in `target`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await fs.writeFile(path.join(library, ODD_NAME), 'committed\n')
    await git(library, ['add', '.'])
    await gitAsTester(library, ['commit', '-m', 'a file with a line break in its name'])
    await stageSubmodule(repository, library, 'lib')
    await fs.writeFile(path.join(repository, ODD_NAME), 'committed\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'the lib submodule, and such a file of the project'])
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function editUnderTheFlag(checkout: string) {
    await git(checkout, ['update-index', '--assume-unchanged', ODD_NAME])
    await fs.writeFile(path.join(checkout, ODD_NAME), 'edited\n')
  }

  function captureSource() {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'line-break-source',
    })
  }

  /** The target's own snapshot, as a handoff into a checkout that exists takes it. */
  async function captureTarget() {
    const source = await captureSource()
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'line-break-target',
      incoming: source.snapshotRef,
    })
  }

  function refusal(file: string, workspace: string) {
    return `File ${JSON.stringify(file)} in ${workspace} has changes that Git is told not to look at (assume-unchanged or skip-worktree), and its name holds a line break, which a handoff cannot carry. Rename the file, or commit or discard its changes, then hand off again.`
  }

  it(
    'is named from the top of the source Workspace when it is in a submodule',
    async () => {
      await editUnderTheFlag(path.join(repository, 'lib'))

      await expect(captureSource()).rejects.toThrow(
        refusal(`lib/${ODD_NAME}`, `the source Workspace (the current checkout)`),
      )

      await expect(openWaggleRefs(repository)).resolves.toBe('')
      await expect(openWaggleRefs(path.join(repository, 'lib'))).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'is named from the top of the target Workspace when it is in a submodule there',
    async () => {
      await editUnderTheFlag(path.join(target, 'lib'))

      await expect(captureTarget()).rejects.toThrow(
        refusal(`lib/${ODD_NAME}`, `the target Workspace (${await workspaceFolderName(target)})`),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'is named in the target Workspace when it is a file of the project there',
    async () => {
      await editUnderTheFlag(target)

      await expect(captureTarget()).rejects.toThrow(
        refusal(ODD_NAME, `the target Workspace (${await workspaceFolderName(target)})`),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

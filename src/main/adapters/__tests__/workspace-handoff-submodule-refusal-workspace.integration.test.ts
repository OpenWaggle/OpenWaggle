import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureExistingWorkspaceSeeds } from '../git/session-workspace-handoff-preparation'
import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']

/*
 * A handoff reads two checkouts of one project, and both are captured. A refusal that said
 * "Submodule lib has a submodule of its own, lib/deep, with changes" did not say in which of the
 * two. Every sentence now names the Workspace by its part in the handoff and by its folder.
 *
 * QA round 17: the folder was its path, which the app shortens to "." in a sentence for the open
 * project or a managed worktree, so it read "(.)". It is now named as the app names it: the
 * current checkout, or the worktree of its branch.
 */
describe('the Workspace a submodule refusal names', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  /** `lib` has a submodule of its own, `deep`, and the project names that commit of `lib`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    const deep = path.join(temporaryRoot, 'deep-origin')
    await git(temporaryRoot, ['init', '-b', 'main', deep])
    await fs.writeFile(path.join(deep, 'deep.txt'), 'one\n')
    await git(deep, ['add', '.'])
    await gitAsTester(deep, ['commit', '-m', 'one'])
    await git(folder, [...FROM_A_FOLDER, 'submodule', 'add', deep, 'deep'])
    await gitAsTester(folder, ['commit', '-m', 'add deep'])
    await git(folder, ['push', '--quiet', 'origin', 'HEAD:refs/heads/with-deep'])
    await git(repository, ['commit', '--all', '-m', 'move lib'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Another checkout of the project, with `lib` and its `deep` checked out. */
  async function checkoutWithSubmodules(name: string) {
    const checkout = path.join(temporaryRoot, name)
    await git(repository, ['worktree', 'add', '-b', name, checkout, 'HEAD'])
    await git(checkout, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
    return checkout
  }

  // The source is clean. The edit is in the target, which is captured too, for the rollback.
  it(
    'names the target, with its folder, when the nested change is in the target',
    async () => {
      const target = await checkoutWithSubmodules('existing')
      await fs.writeFile(path.join(target, 'lib', 'deep', 'deep.txt'), 'edited in the target\n')

      const refusal = await captureExistingWorkspaceSeeds({
        projectPath: repository,
        sourceWorkingPath: repository,
        targetWorkingPath: target,
        transferId: 'names',
      }).catch((error: unknown) => error)

      expect(refusal).toMatchObject({
        code: 'workspace_submodule_refused',
        cause: { submodule: 'lib', reason: 'nested-submodule-changed' },
      })
      expect(Reflect.get(Object(Reflect.get(Object(refusal), 'cause')), 'message')).toBe(
        `Submodule lib in the target Workspace (the worktree of branch existing) has a submodule of its own, lib/deep, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in lib/deep there first.`,
      )
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "names the project's own folder the current checkout, and a worktree without a branch by its folder",
    async () => {
      const detached = path.join(temporaryRoot, 'detached-folder')
      await git(repository, ['worktree', 'add', '--detach', detached, 'HEAD'])

      expect(await workspaceFolderName(repository)).toBe('the current checkout')
      expect(await workspaceFolderName(detached)).toBe('the worktree in folder detached-folder')
      expect(await workspaceFolderName(path.join(temporaryRoot, 'gone'))).toBe(
        'the worktree in folder gone',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The source is a worktree, not the project's folder: its own folder is the one named, at an
  // apply that only has the snapshot to read it from.
  it(
    'names the source by the folder it was captured in, and the target by its own',
    async () => {
      const source = await checkoutWithSubmodules('source')
      const target = await checkoutWithSubmodules('existing')
      await git(source, ['rm', '--quiet', 'lib'])
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: source,
        workspaceId: 'names-source',
      })

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed }),
      ).rejects.toThrow(
        `Submodule lib was removed in the source Workspace (the worktree of branch source) and is checked out in the target Workspace (the worktree of branch existing). Remove it in the target first, or hand off to a new worktree.`,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureExistingWorkspaceSeeds } from '../git/session-workspace-handoff-preparation'
import { captureWorkspaceHandoffSeed } from '../git/workspace-handoff-snapshot'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const FLAGS = ['--assume-unchanged', '--skip-worktree']

function refusal(input: { role: string; workspace: string; nested: string; file: string }) {
  return `Submodule lib in the ${input.role} Workspace (${input.workspace}) has a submodule of its own, ${input.nested}, where file ${input.file} has changes that Git is told not to look at (assume-unchanged or skip-worktree). A handoff carries submodules one level deep: commit or discard the changes to ${input.file} in ${input.nested} there first.`
}

/*
 * A handoff carries submodules one level deep, and refuses a submodule whose own submodule has
 * changes. It found those with `git status`, which reads a file marked assume-unchanged or
 * skip-worktree as unchanged whatever it holds: an edit in such a file of a nested submodule
 * stayed behind, and nothing said so. The flags are read too now, and the edit is refused by name.
 */
describe('a Workspace handoff of a submodule whose own submodule has an edit Git does not look at', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  /** A repository at `<temporaryRoot>/<name>-origin` with one committed file, `<name>.txt`. */
  async function origin(name: string) {
    const created = path.join(temporaryRoot, `${name}-origin`)
    await git(temporaryRoot, ['init', '-b', 'main', created])
    await fs.writeFile(path.join(created, `${name}.txt`), 'one\n')
    await git(created, ['add', '.'])
    await gitAsTester(created, ['commit', '-m', 'one'])
    return created
  }

  /** `lib` has a submodule of its own, `deep`, which has one too, `deeper`. All are checked out. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    const deeper = await origin('deeper')
    const deep = await origin('deep')
    await git(deep, [...FROM_A_FOLDER, 'submodule', 'add', deeper, 'deeper'])
    await gitAsTester(deep, ['commit', '-m', 'add deeper'])
    await git(folder, [...FROM_A_FOLDER, 'submodule', 'add', deep, 'deep'])
    await git(folder, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
    await gitAsTester(folder, ['commit', '-m', 'add deep'])
    await git(folder, ['push', '--quiet', 'origin', 'HEAD:refs/heads/with-deep'])
    await git(repository, ['commit', '--all', '-m', 'move lib'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function capture() {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'nested-hidden',
    })
  }

  /** Marks the one file of a nested submodule with `flag` and edits it. */
  async function editHidden(nested: string, name: string, flag: string) {
    await git(nested, ['update-index', flag, name])
    await fs.writeFile(path.join(nested, name), 'edited, and Git is not to look\n')
  }

  async function expectNothingKept() {
    await expect(openWaggleRefs(repository)).resolves.toBe('')
    await expect(openWaggleRefs(folder)).resolves.toBe('')
  }

  // Nothing else changed anywhere: `git status` reads the project, `lib` and `deep` clean.
  it.each(FLAGS)(
    'refuses, by name, an edit under %s in a nested submodule that is its only change',
    async (flag) => {
      await editHidden(path.join(folder, 'deep'), 'deep.txt', flag)
      await expect(statusOf(repository)).resolves.toBe('')
      await expect(statusOf(folder)).resolves.toBe('')

      const refused = await capture().catch((error: unknown) => error)

      expect(refused).toMatchObject({
        name: 'WorkspaceHandoffSubmoduleRefusal',
        submodule: 'lib',
        reason: 'nested-submodule-hidden-edit',
        message: refusal({
          role: 'source',
          workspace: repository,
          nested: 'lib/deep',
          file: 'deep.txt',
        }),
      })
      await expectNothingKept()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses it too when the submodule around it has changes of its own',
    async () => {
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      await editHidden(path.join(folder, 'deep'), 'deep.txt', '--assume-unchanged')

      await expect(capture()).rejects.toThrow(
        refusal({ role: 'source', workspace: repository, nested: 'lib/deep', file: 'deep.txt' }),
      )
      await expectNothingKept()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses one two submodules down, by its whole path',
    async () => {
      await editHidden(path.join(folder, 'deep', 'deeper'), 'deeper.txt', '--skip-worktree')

      await expect(capture()).rejects.toThrow(
        refusal({
          role: 'source',
          workspace: repository,
          nested: 'lib/deep/deeper',
          file: 'deeper.txt',
        }),
      )
      await expectNothingKept()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The edit is in the target, which is captured too, for the rollback.
  it(
    'names the target when the edit is in the target',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
      await editHidden(path.join(target, 'lib', 'deep'), 'deep.txt', '--assume-unchanged')
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

      const refused = await captureExistingWorkspaceSeeds({
        projectPath: repository,
        sourceWorkingPath: repository,
        targetWorkingPath: target,
        transferId: 'nested-hidden',
      }).catch((error: unknown) => error)

      expect(refused).toMatchObject({
        code: 'workspace_submodule_refused',
        cause: {
          reason: 'nested-submodule-hidden-edit',
          message: refusal({
            role: 'target',
            workspace: target,
            nested: 'lib/deep',
            file: 'deep.txt',
          }),
        },
      })
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The flag alone hides nothing: the file holds what Git stores for it.
  it(
    'captures a nested submodule whose flagged file has no edit',
    async () => {
      await git(path.join(folder, 'deep'), ['update-index', '--assume-unchanged', 'deep.txt'])
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

      await expect(capture()).resolves.toMatchObject({ snapshotRef: expect.any(String) })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

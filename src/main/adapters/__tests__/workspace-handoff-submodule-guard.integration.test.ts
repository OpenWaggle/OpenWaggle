import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureNewWorkspaceSeed } from '../git/session-workspace-handoff-preparation'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { WorkspaceHandoffSubmoduleRefusal } from '../git/workspace-handoff-submodule-refusal'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  everythingIn,
  git,
  gitAsTester,
  handOffToNewWorktree,
  openWaggleRefs,
  projectState,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']

/*
 * A handoff carries submodules one level deep, into a target with no checkout of the submodule
 * or a clean one at the commit its HEAD names. Everything else is refused before the first
 * write, with a sentence that names the submodule, instead of failing somewhere in the middle.
 */
describe('a Workspace handoff that cannot carry a submodule', () => {
  let temporaryRoot = ''
  let repository = ''
  let library = ''
  let folder = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ library, folder } = await addSubmodule({ temporaryRoot, repository }))
    target = path.join(temporaryRoot, 'existing')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A worktree of the repository at its HEAD, as a person's other checkout. */
  async function existingCheckout(submodule: 'not checked out' | 'checked out') {
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    if (submodule === 'checked out') {
      await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
    }
  }

  function capture(workspaceId = 'guarded') {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId,
    })
  }

  /** Applies the source's handoff to the target and answers the refusal it ends with. */
  async function refusalOfHandOff() {
    const seed = await capture()
    const before = await everythingIn(target)
    const refusal = await applyWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      ...seed,
    }).catch((error: unknown) => error)
    // Refused before the first write: no file and nothing in the Git directory changed.
    await expect(everythingIn(target)).resolves.toEqual(before)
    if (!(refusal instanceof WorkspaceHandoffSubmoduleRefusal)) {
      throw new Error(`Expected a submodule refusal, got: ${String(refusal)}`)
    }
    return { submodule: refusal.submodule, reason: refusal.reason, sentence: refusal.message }
  }

  /** The library gets a submodule of its own, `deep`, checked out in the source's `lib`. */
  async function addNestedSubmodule() {
    const deep = path.join(temporaryRoot, 'deep-origin')
    await git(temporaryRoot, ['init', '-b', 'main', deep])
    await fs.writeFile(path.join(deep, 'deep.txt'), 'one\n')
    await git(deep, ['add', '.'])
    await gitAsTester(deep, ['commit', '-m', 'one'])
    await git(folder, [...FROM_A_FOLDER, 'submodule', 'add', deep, 'deep'])
    await gitAsTester(folder, ['commit', '-m', 'add deep'])
    await git(folder, ['push', '--quiet', 'origin', 'HEAD:refs/heads/with-deep'])
    await git(repository, ['commit', '--all', '-m', 'move lib'])
  }

  it.each([
    ['an edited file', () => fs.writeFile(path.join(folder, 'deep', 'deep.txt'), 'edited\n')],
    [
      'a new commit',
      async () => {
        const deep = path.join(folder, 'deep')
        await fs.writeFile(path.join(deep, 'deep.txt'), 'two\n')
        await gitAsTester(deep, ['commit', '--all', '-m', 'two'])
      },
    ],
  ])(
    'refuses at capture a submodule whose own submodule holds %s, and leaves no ref',
    async (_work, change) => {
      await addNestedSubmodule()
      await change()

      const refusal = await captureNewWorkspaceSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'nested',
      }).catch((error: unknown) => error)

      expect(refusal).toMatchObject({
        code: 'workspace_submodule_refused',
        cause: { submodule: 'lib', reason: 'nested-submodule-changed' },
      })
      expect(String(Reflect.get(Object(refusal), 'cause'))).toContain(
        `Submodule lib in the source Workspace (${await workspaceFolderName(repository)}) has a submodule of its own, lib/deep, with changes or at another commit.`,
      )
      await expect(openWaggleRefs(folder)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'carries a submodule whose own submodule is unchanged, one level deep',
    async () => {
      await addNestedSubmodule()
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      const source = await projectState(repository)

      const carried = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(projectState(carried)).resolves.toEqual(source)
      await expect(fs.readdir(path.join(carried, 'lib', 'deep'))).resolves.toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses a submodule the target has checked out with edits of its own',
    async () => {
      await existingCheckout('checked out')
      await fs.writeFile(path.join(target, 'lib', 'mine.txt'), 'mine\n')
      await commitInSubmodule(folder, 'two\n')

      await expect(refusalOfHandOff()).resolves.toEqual({
        submodule: 'lib',
        reason: 'target-has-edits',
        sentence: `Submodule lib has uncommitted changes of its own in the target Workspace (${await workspaceFolderName(target)}). Commit or discard them there first.`,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The handoff leaves this submodule alone, but the target would not read as the source does.
  const ownStates: readonly (readonly [string, string, () => Promise<void>])[] = [
    [
      'edits of its own',
      'target-has-edits',
      () => fs.writeFile(path.join(target, 'lib', 'mine.txt'), 'mine\n'),
    ],
    [
      'another commit',
      'target-at-another-commit',
      async () => void (await commitInSubmodule(path.join(target, 'lib'), 'theirs\n')),
    ],
  ]
  it.each(ownStates)(
    'refuses a target whose submodule has %s when the handoff does not carry that submodule',
    async (_state, reason, change) => {
      await existingCheckout('checked out')
      await change()
      await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')

      await expect(refusalOfHandOff()).resolves.toMatchObject({ submodule: 'lib', reason })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses a submodule the target has checked out at a third commit',
    async () => {
      await existingCheckout('checked out')
      await commitInSubmodule(path.join(target, 'lib'), 'theirs\n')
      await commitInSubmodule(folder, 'two\n')

      const refusal = await refusalOfHandOff()

      expect(refusal.reason).toBe('target-at-another-commit')
      expect(refusal.sentence).toContain(
        `Submodule lib is checked out in the target Workspace (${await workspaceFolderName(target)}) at a commit that the target's HEAD does not name.`,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses a submodule whose repository the target keeps without its files',
    async () => {
      await existingCheckout('checked out')
      await git(target, ['submodule', 'deinit', '--force', 'lib'])
      await commitInSubmodule(folder, 'two\n')

      const refusal = await refusalOfHandOff()

      expect(refusal.reason).toBe('target-repository-without-checkout')
      expect(refusal.sentence).toContain(
        `A repository for submodule lib is kept in the target Workspace (${await workspaceFolderName(target)}) without its files.`,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses a removed submodule that the target has checked out',
    async () => {
      await existingCheckout('checked out')
      await git(repository, ['rm', '--quiet', 'lib'])

      const refusal = await refusalOfHandOff()

      expect(refusal.reason).toBe('removed-in-source')
      expect(refusal.sentence).toContain(
        `Submodule lib was removed in the source Workspace (${await workspaceFolderName(repository)}) and is checked out in the target Workspace (${await workspaceFolderName(target)}).`,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  describe('for a submodule the source moved without checking it out', () => {
    /** The source has no checkout of `lib`, and its index names a commit only the library has. */
    async function moveTheCommitOnly() {
      await fs.writeFile(path.join(library, 'lib.txt'), 'upstream\n')
      await gitAsTester(library, ['commit', '--all', '-m', 'upstream'])
      const upstream = await git(library, ['rev-parse', 'HEAD'])
      await git(repository, ['submodule', 'deinit', '--force', 'lib'])
      await git(repository, ['update-index', '--cacheinfo', `160000,${upstream},lib`])
    }

    it(
      'refuses a target that has it checked out',
      async () => {
        await existingCheckout('checked out')
        await moveTheCommitOnly()

        const refusal = await refusalOfHandOff()

        expect(refusal.reason).toBe('moved-without-checkout')
        expect(refusal.sentence).toContain(
          `Submodule lib points at another commit in the source Workspace (${await workspaceFolderName(repository)}) without being checked out there, so its files cannot be brought to the target Workspace (${await workspaceFolderName(target)})`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // Only the commit the project names changes, in the source and in the target alike.
    it(
      'carries the commit alone into a target that has no checkout of it either',
      async () => {
        await moveTheCommitOnly()
        const source = await statusOf(repository)
        expect(source).toBe('M  lib')

        const carried = await handOffToNewWorktree({ temporaryRoot, repository })

        await expect(statusOf(carried)).resolves.toBe(source)
        await expect(git(carried, ['ls-files', '--stage', 'lib'])).resolves.toBe(
          await git(repository, ['ls-files', '--stage', 'lib']),
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  it.each([
    [
      'its repository was deleted',
      () => fs.rm(path.join(repository, '.git', 'modules', 'lib'), { recursive: true }),
    ],
    [
      'its snapshot was released',
      async () => void (await git(folder, ['update-ref', '-d', await openWaggleRefs(folder)])),
    ],
  ])(
    'refuses a deferred apply when the source submodule is gone since the capture: %s',
    async (_how, lose) => {
      await existingCheckout('not checked out')
      await commitInSubmodule(folder, 'two\n')
      const seed = await capture('deferred')
      const before = await everythingIn(target)
      await lose()

      const refusal = await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...seed,
      }).catch((error: unknown) => error)

      expect(refusal).toBeInstanceOf(WorkspaceHandoffSubmoduleRefusal)
      expect(refusal).toMatchObject({ submodule: 'lib', reason: 'source-snapshot-gone' })
      expect(String(refusal)).toContain(
        `Submodule lib is no longer in the source Workspace (${await workspaceFolderName(repository)}) as it was when the handoff was captured`,
      )
      await expect(everythingIn(target)).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

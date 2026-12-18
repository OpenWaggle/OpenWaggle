import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  git,
  gitAsTester,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  COMMITTED,
  editWhatGitDoesNotLookAt,
  editWhatGitSkips,
  existingCheckout,
  NOT_LOOKED_AT,
  planNewFile,
  repositoryWithLibrary,
  SKIPPED,
  submoduleIn,
} from './workspace-handoff-submodule-hidden.test-support'

/*
 * A handoff carried a submodule's commit, index and files, and not what the submodule's index
 * holds besides: its flags, and the edits to files Git is told not to look at. The target's
 * submodule read `git add -N` files as untracked, and an edit under assume-unchanged or
 * skip-worktree stayed behind in the source without a word. A submodule with nothing but such an
 * edit was not carried at all. They are carried now as the project's are.
 */
describe('a Workspace handoff of a submodule with index flags and edits Git does not look at', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function everyKind() {
    await editWhatGitDoesNotLookAt(folder)
    await editWhatGitSkips(folder)
    await planNewFile(folder)
  }

  /** The file itself, not what it holds: Git writes a file by putting a new one in its place. */
  async function fileOf(checkout: string, name: string) {
    return (await fs.stat(path.join(checkout, name))).ino
  }

  function capture(workingPath: string, workspaceId: string) {
    return captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
  }

  it(
    'brings the flags and the edits into a new worktree',
    async () => {
      await everyKind()

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = await submoduleIn(target)
      expect(carried).toEqual(await submoduleIn(repository))
      expect(carried).toMatchObject({
        status: 'A planned.txt',
        marks: 'h config.txt\nH lib.txt\nS local.txt\nH planned.txt',
        config: NOT_LOOKED_AT,
        local: SKIPPED,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Nothing in the source reads as changed: `git status` is empty in the project and in `lib`.
  it(
    'brings a submodule whose only change is an edit Git is told not to look at',
    async () => {
      await editWhatGitDoesNotLookAt(folder)
      expect(await submoduleIn(repository)).toMatchObject({ project: '', status: '' })

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
      await expect(fs.readFile(path.join(target, 'lib', 'config.txt'), 'utf8')).resolves.toBe(
        NOT_LOOKED_AT,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'brings the flags and the edits into a submodule an existing checkout has',
    async () => {
      await everyKind()
      const target = await existingCheckout(temporaryRoot, repository)
      const source = await capture(repository, 'hidden-source')

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
      // A second apply finds everything in place.
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes the target, a file the target edited under the same flag',
    async () => {
      await everyKind()
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const target = await existingCheckout(temporaryRoot, repository)
      await editWhatGitDoesNotLookAt(path.join(target, 'lib'), 'the target has its own\n')
      const before = await submoduleIn(target)
      const untouched = await fileOf(target, 'old.txt')
      const source = await capture(repository, 'hidden-source')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File lib/config.txt has changes in the target Workspace (${await workspaceFolderName(target)}) that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings other changes to it. Commit or discard the ones there first.`,
      )

      expect(await submoduleIn(target)).toEqual(before)
      await expect(fileOf(target, 'old.txt')).resolves.toBe(untouched)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // As a sparse checkout leaves a file it skips.
  it(
    'refuses, before it writes the target, a file the target does not have on disk',
    async () => {
      await editWhatGitSkips(folder)
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const target = await existingCheckout(temporaryRoot, repository)
      await git(path.join(target, 'lib'), ['update-index', '--skip-worktree', 'local.txt'])
      await fs.rm(path.join(target, 'lib', 'local.txt'))
      const untouched = await fileOf(target, 'old.txt')
      const source = await capture(repository, 'hidden-source')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File lib/local.txt is not on disk in the target Workspace (${await workspaceFolderName(target)}), and the handoff brings changes to it that Git is told not to look at (assume-unchanged or skip-worktree). Check the file out there first.`,
      )

      await expect(fileOf(target, 'old.txt')).resolves.toBe(untouched)
      await expect(fs.access(path.join(target, 'lib', 'local.txt'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The mismatch is an ignore rule added after the capture, as in the refused-apply cases.
  it(
    'puts the submodule back, flags and files, when the apply is refused after it wrote them',
    async () => {
      await everyKind()
      await fs.writeFile(path.join(repository, 'private.txt'), 'private\n')
      const target = await existingCheckout(temporaryRoot, repository)
      const before = await submoduleIn(target)
      const source = await capture(repository, 'hidden-source')
      await fs.writeFile(path.join(repository, '.git', 'info', 'exclude'), 'private.txt\n')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')

      expect(await submoduleIn(target)).toEqual(before)
      expect(before).toMatchObject({ config: COMMITTED, local: COMMITTED })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    ['every kind of change', everyKind],
    ['nothing but an edit Git is told not to look at', () => editWhatGitDoesNotLookAt(folder)],
  ])(
    'puts the submodule back, flags and files, when a handoff of %s is rolled back',
    async (_what, change) => {
      await change()
      const target = await existingCheckout(temporaryRoot, repository)
      const before = await submoduleIn(target)
      const source = await capture(repository, 'hidden-source')
      const own = await capture(target, 'hidden-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })

      expect(await submoduleIn(target)).toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /** The source's submodule gets a commit that changes `config.txt`, and then a hidden edit. */
  async function commitAndEditConfig() {
    await fs.writeFile(path.join(folder, 'config.txt'), 'a second version\n')
    await gitAsTester(folder, ['commit', '--all', '-m', 'a second version'])
    await editWhatGitDoesNotLookAt(folder)
    return git(folder, ['rev-parse', 'HEAD'])
  }

  // The target's file is its own commit's when the handoff is checked before the first write.
  it(
    'brings the edit into a submodule the apply moves to another commit',
    async () => {
      const target = await existingCheckout(temporaryRoot, repository)
      const commit = await commitAndEditConfig()
      const source = await capture(repository, 'hidden-source')

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
      await expect(git(path.join(target, 'lib'), ['rev-parse', 'HEAD'])).resolves.toBe(commit)
      expect(await submoduleIn(target)).toMatchObject({ config: NOT_LOOKED_AT })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes, a file the target edited under the flag at another commit',
    async () => {
      const target = await existingCheckout(temporaryRoot, repository)
      await editWhatGitDoesNotLookAt(path.join(target, 'lib'), 'the target has its own\n')
      const before = await submoduleIn(target)
      await commitAndEditConfig()
      const source = await capture(repository, 'hidden-source')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File lib/config.txt has changes in the target Workspace (${await workspaceFolderName(target)})`,
      )

      expect(await submoduleIn(target)).toEqual(before)
      await expect(git(target, ['for-each-ref', 'refs/worktree'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // After the rollback the target's submodule reads, tree for tree, as the handoff's snapshot.
  it(
    'brings the edit again when the handoff is applied after its rollback',
    async () => {
      await editWhatGitDoesNotLookAt(folder)
      const target = await existingCheckout(temporaryRoot, repository)
      const source = await capture(repository, 'hidden-source')
      const own = await capture(target, 'hidden-target')
      const handoff = { projectPath: repository, workingPath: target, ...source }
      await applyWorkspaceHandoffSeed(handoff)
      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })

      await applyWorkspaceHandoffSeed(handoff)

      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The target's own edit under the flag is not the handoff's to take back.
  it(
    'keeps an edit the target already had under the flag when the handoff is rolled back',
    async () => {
      await editWhatGitDoesNotLookAt(folder)
      await editWhatGitSkips(folder)
      const target = await existingCheckout(temporaryRoot, repository)
      await editWhatGitDoesNotLookAt(path.join(target, 'lib'))
      const before = await submoduleIn(target)
      const source = await capture(repository, 'hidden-source')
      const own = await capture(target, 'hidden-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })

      expect(await submoduleIn(target)).toEqual(before)
      expect(before).toMatchObject({ config: NOT_LOOKED_AT, local: COMMITTED })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

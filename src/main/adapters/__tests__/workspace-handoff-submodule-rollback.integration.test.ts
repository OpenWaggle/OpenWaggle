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
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  filesUnder,
  gitDirFiles,
  git,
  gitAsTester,
  projectState,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const CHANGED = 'Target Workspace changed after handoff apply; rollback preserved user edits.'

/*
 * A handoff to an existing checkout is rolled back when the Session move it belongs to fails.
 * The rollback took the project's files back and left a carried submodule where the handoff put
 * it; it now puts the submodule back too: removed, or at the commit and branch it was on.
 */
describe('the rollback of a Workspace handoff that carried a submodule', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** The person's other checkout has the submodule checked out, on a branch of its own. */
  async function checkOutTargetSubmodule() {
    await git(target, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
    await git(path.join(target, 'lib'), ['checkout', '-b', 'mine'])
  }

  /** A new commit of the submodule, staged, with a modified and an untracked file on top. */
  async function changeSourceSubmodule() {
    await commitInSubmodule(folder, 'two\n')
    await git(repository, ['add', 'lib'])
    await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
    await fs.writeFile(path.join(folder, 'untracked.txt'), 'untracked\n')
  }

  /** Every file of the target and of its own Git directory, by name, with its state. */
  async function everythingInTarget() {
    return {
      state: await projectState(target),
      files: await filesUnder(target),
      // Reading a checkout's files writes objects, and Git logs what it does: neither is state.
      gitDir: (await gitDirFiles(target)).filter(
        (name) => !/(^|\/)(logs|objects)(\/|$)/u.test(name),
      ),
    }
  }

  /** Captures both ends and applies the handoff, as a move to an existing Workspace does. */
  async function handOff() {
    const capture = (workingPath: string, workspaceId: string) =>
      captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
    const source = await capture(repository, 'rollback-source')
    const before = await capture(target, 'rollback-target')
    await applyWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      sourceHead: source.sourceHead,
      snapshotRef: source.snapshotRef,
    })
    return () =>
      restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })
  }

  it(
    'moves a submodule the target had checked out back to its commit and branch',
    async () => {
      await checkOutTargetSubmodule()
      const before = await everythingInTarget()
      await changeSourceSubmodule()
      const rollBack = await handOff()
      expect((await projectState(target)).submodule?.status).toBe('M lib.txt\n?? untracked.txt')

      await rollBack()

      expect(before.state.submodule?.branch).toBe('refs/heads/mine')
      await expect(everythingInTarget()).resolves.toEqual(before)
      // A second rollback finds the target already back.
      await rollBack()
      await expect(everythingInTarget()).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes a submodule the handoff checked out, with its repository',
    async () => {
      const before = await everythingInTarget()
      await changeSourceSubmodule()
      const rollBack = await handOff()
      expect((await projectState(target)).submodule).not.toBeNull()

      await rollBack()

      await expect(everythingInTarget()).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a submodule that was edited in the target after the handoff',
    async () => {
      await checkOutTargetSubmodule()
      await changeSourceSubmodule()
      const rollBack = await handOff()
      await fs.writeFile(path.join(target, 'lib', 'untracked.txt'), 'edited since\n')
      const edited = await everythingInTarget()

      await expect(rollBack()).rejects.toThrow(CHANGED)

      await expect(everythingInTarget()).resolves.toEqual(edited)
      await expect(fs.readFile(path.join(target, 'lib', 'untracked.txt'), 'utf8')).resolves.toBe(
        'edited since\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The rollback would delete the repository the handoff created, and this commit with it.
  it(
    'keeps a submodule the handoff checked out once a branch there holds a commit of its own',
    async () => {
      await changeSourceSubmodule()
      const rollBack = await handOff()
      const lib = path.join(target, 'lib')
      const own = await gitAsTester(lib, ['commit-tree', '-p', 'HEAD', '-m', 'mine', 'HEAD^{tree}'])
      await git(lib, ['update-ref', 'refs/heads/mine', own])
      const kept = await everythingInTarget()

      await expect(rollBack()).rejects.toThrow(
        `Submodule lib has commits of its own in the target Workspace (${await workspaceFolderName(target)}); rollback kept it.`,
      )

      await expect(everythingInTarget()).resolves.toEqual(kept)
      await expect(git(lib, ['rev-parse', 'refs/heads/mine'])).resolves.toBe(own)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The checkout is as the handoff left it, and the commit can still be had back from the reflog.
  it(
    'keeps a submodule the handoff checked out when only a reflog there holds a commit of its own',
    async () => {
      await changeSourceSubmodule()
      const rollBack = await handOff()
      const lib = path.join(target, 'lib')
      const applied = await projectState(target)
      await gitAsTester(lib, ['commit', '--allow-empty', '-m', 'mine'])
      const own = await git(lib, ['rev-parse', 'HEAD'])
      await git(lib, ['reset', '--soft', '--quiet', 'HEAD~1'])
      // Git's own notes of the commit and the step back (`ORIG_HEAD`) are files of the Git directory.
      const kept = await everythingInTarget()
      expect(kept.state).toEqual(applied)
      await expect(git(lib, ['for-each-ref', '--contains', own])).resolves.toBe('')
      await expect(git(lib, ['reflog', '--format=%H'])).resolves.toContain(own)

      await expect(rollBack()).rejects.toThrow(
        `Submodule lib has commits of its own in the target Workspace (${await workspaceFolderName(target)}); rollback kept it.`,
      )

      await expect(everythingInTarget()).resolves.toEqual(kept)
      await expect(git(lib, ['log', '-1', '--format=%s', own])).resolves.toBe('mine')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

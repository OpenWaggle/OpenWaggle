import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureExistingWorkspaceSeeds } from '../git/session-workspace-handoff-preparation'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * Git does not know a folder that holds nothing. A refused handoff that had written a file into
 * one took the folder away with the file when it put the target back, and so did a rollback.
 */
describe('the empty folders of a target whose handoff is taken back', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  /** The target holds an empty `docs`, and a `deep` that holds only an empty `inner`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.mkdir(path.join(target, 'docs'))
    await fs.mkdir(path.join(target, 'deep', 'inner'), { recursive: true })
    await fs.mkdir(at('docs'))
    await fs.writeFile(at('docs', 'new.txt'), 'new\n')
    await fs.mkdir(at('deep', 'inner'), { recursive: true })
    await fs.writeFile(at('deep', 'inner', 'x.txt'), 'x\n')
    await fs.mkdir(at('made'))
    await fs.writeFile(at('made', 'by-the-handoff.txt'), 'made\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function refusalOfHandOff() {
    const source = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'folders-source',
    })
    return {
      source,
      apply: () =>
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
    }
  }

  async function expectTheFoldersAsBefore() {
    await expect(fs.readdir(path.join(target, 'docs'))).resolves.toEqual([])
    await expect(fs.readdir(path.join(target, 'deep'))).resolves.toEqual(['inner'])
    await expect(fs.readdir(path.join(target, 'deep', 'inner'))).resolves.toEqual([])
    // A folder the handoff made is not kept.
    await expect(fs.access(path.join(target, 'made'))).rejects.toThrow()
    await expect(statusOf(target)).resolves.toBe('')
  }

  // Refused after both patches were written whole: an ignore rule added after the capture.
  it(
    'keeps them when the patches are taken back in reverse',
    async () => {
      await fs.writeFile(at('private.txt'), 'private\n')
      const { apply } = await refusalOfHandOff()
      await fs.writeFile(at('.git', 'info', 'exclude'), 'private.txt\n')

      await expect(apply()).rejects.toThrow(
        'Target Workspace did not match the handoff snapshot after apply.',
      )

      await expectTheFoldersAsBefore()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Refused halfway: the file `stops` cannot replace the folder the target holds there.
  it(
    'keeps them when a half-written apply is taken back path by path',
    async () => {
      await fs.writeFile(at('.git', 'info', 'exclude'), '*.log\n')
      await fs.mkdir(path.join(target, 'stops'))
      await fs.writeFile(path.join(target, 'stops', 'keep.log'), 'mine\n')
      await fs.writeFile(at('stops'), 'a file where the target has a folder\n')
      const { apply } = await refusalOfHandOff()

      await expect(apply()).rejects.toThrow('Applying Workspace handoff worktree patch failed')

      await expectTheFoldersAsBefore()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The rollback runs in a later call. It reads the folders from the target's own snapshot,
  // which the handoff takes before it applies.
  it(
    'keeps them when the handoff is rolled back',
    async () => {
      const { source, target: before } = await captureExistingWorkspaceSeeds({
        projectPath: repository,
        sourceWorkingPath: repository,
        targetWorkingPath: target,
        transferId: 'folders',
      })
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expect(fs.readdir(path.join(target, 'docs'))).resolves.toEqual(['new.txt'])

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expectTheFoldersAsBefore()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS, statusOf } from './workspace-handoff-git.test-support'
import {
  CHECKED,
  FLAGS_SET_IN_SUBMODULE,
  HIDDEN_EDITS_BACK_IN_SUBMODULE,
  HIDDEN_EDITS_WRITTEN_IN_SUBMODULE,
  recordIn,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'
import {
  editWhatGitDoesNotLookAt,
  editWhatGitSkips,
  existingCheckout,
  planNewFile,
  repositoryWithLibrary,
  submoduleIn,
} from './workspace-handoff-submodule-hidden.test-support'

/** The steps a carry takes after the submodule's own patches, to the apply's last. */
const HIDDEN_STEPS = [HIDDEN_EDITS_WRITTEN_IN_SUBMODULE, FLAGS_SET_IN_SUBMODULE, CHECKED]

/*
 * The app quits after a handoff gave a submodule its index flags or the edits Git is told not to
 * look at. None of them shows in a tree, so what the next handoff takes back is read from the
 * record the apply left in the checkout.
 */
describe('a handoff of a submodule with index flags and hidden edits that the app quit in the middle of', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function everyKind() {
    await editWhatGitDoesNotLookAt(folder)
    await editWhatGitSkips(folder)
    await planNewFile(folder)
  }

  /** Sends the source's handoff to `target` with an app that quits after `step`. */
  async function quitAfter(step: string, target: string) {
    const app = await startApp()
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'interrupted',
    })
    await stoppedAfter(step, () =>
      app.apply({ projectPath: repository, workingPath: target, ...seed }),
    )
    return seed
  }

  /** The next thing that opens the checkout, in an app started again. */
  async function openAgain(target: string) {
    const app = await startApp()
    await app.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })
  }

  it.each(HIDDEN_STEPS)(
    'puts a submodule the target had back as it was, when the app quit after %s',
    async (step) => {
      await everyKind()
      const target = await existingCheckout(temporaryRoot, repository)
      const before = await submoduleIn(target)
      await quitAfter(step, target)
      expect(await submoduleIn(target)).not.toEqual(before)

      await openAgain(target)

      expect(await submoduleIn(target)).toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The submodule reads as untouched: same commit, and `git status` shows nothing.
  it(
    'takes back an edit Git is told not to look at when it is all the handoff brought',
    async () => {
      await fs.writeFile(path.join(repository, 'old.txt'), 'moved\n')
      await editWhatGitDoesNotLookAt(folder)
      const target = await existingCheckout(temporaryRoot, repository)
      const before = await submoduleIn(target)
      await quitAfter(FLAGS_SET_IN_SUBMODULE, target)
      expect(await submoduleIn(target)).toMatchObject({ project: '', status: '' })
      expect(await submoduleIn(target)).not.toEqual(before)

      await openAgain(target)

      expect(await submoduleIn(target)).toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each(HIDDEN_STEPS)(
    'removes a submodule the apply checked out, when the app quit after %s',
    async (step) => {
      await everyKind()
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await quitAfter(step, target)
      await expect(fs.readdir(path.join(target, 'lib'))).resolves.not.toEqual([])

      await openAgain(target)

      await expect(fs.readdir(path.join(target, 'lib'))).resolves.toEqual([])
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'finishes a rollback that the app quit in the middle of the submodule',
    async () => {
      await everyKind()
      const target = await existingCheckout(temporaryRoot, repository)
      const before = await submoduleIn(target)
      const app = await startApp()
      const capture = (workingPath: string, workspaceId: string) =>
        app.capture({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'interrupted')
      const own = await capture(target, 'interrupted-target')
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      await stoppedAfter(HIDDEN_EDITS_BACK_IN_SUBMODULE, () =>
        app.rollBack({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: own.snapshotRef,
        }),
      )

      await openAgain(target)

      expect(await submoduleIn(target)).toEqual(before)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

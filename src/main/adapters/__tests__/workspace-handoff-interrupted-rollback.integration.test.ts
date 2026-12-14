import fs from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { everythingIn, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  carried,
  CHECKOUT_MOVED,
  EMPTY_FOLDERS_BACK,
  FLAGS_SET,
  HIDDEN_EDITS_BACK,
  RECORD,
  RECORD_WRITTEN,
  recordIn,
  sourceWithEveryKindOfChange,
  startApp,
  stoppedAfter,
  SUBMODULES_BACK,
} from './workspace-handoff-interrupted-apply.test-support'

/** The steps of a rollback around its submodules, in order. */
const FIRST_STEPS = [RECORD_WRITTEN, FLAGS_SET]
const LAST_STEPS = [
  SUBMODULES_BACK,
  'Workspace handoff rollback index patch',
  'Workspace handoff rollback worktree patch',
  HIDDEN_EDITS_BACK,
  EMPTY_FOLDERS_BACK,
]
/** The steps that put back a submodule the target had checked out at an older commit. */
const MOVING_BACK = [
  'submodule lib worktree undo patch',
  'submodule lib index undo patch',
  CHECKOUT_MOVED,
  'Putting back: update-ref',
]

/*
 * A rollback writes a checkout in steps, as an apply does: the index flags, each submodule, the
 * index, the files. When the app quit between two of them the target was neither the handoff's
 * nor its own, and the next rollback refused it as "changed after handoff apply". The rollback
 * now records itself in the checkout as an apply does, with what the target was before the
 * handoff, and whatever opens the checkout next takes it there.
 */
describe('a Workspace handoff rollback that the app quit in the middle of', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let checkOutSubmoduleInTarget: () => Promise<unknown> = async () => undefined

  beforeEach(async () => {
    ;({ temporaryRoot, repository, target, checkOutSubmoduleInTarget } =
      await sourceWithEveryKindOfChange())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /**
   * Hands the source off to the target, then rolls that back with an app that quits after
   * `step`. Answers the rollback, to run again, and the target as it was before the handoff.
   */
  async function quitRollbackAfter(step: string) {
    const app = await startApp()
    const source = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'rolled-back',
    })
    const own = await app.capture({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'rolled-back-target',
      incoming: source.snapshotRef,
    })
    const before = await everythingIn(target)
    const handoff = { projectPath: repository, workingPath: target, ...source }
    await app.apply(handoff)
    await expect(carried(target)).resolves.toEqual(await carried(repository))
    const rollback = {
      projectPath: repository,
      workingPath: target,
      sourceHead: source.sourceHead,
      appliedSnapshotRef: source.snapshotRef,
      targetSnapshotRef: own.snapshotRef,
    }
    await stoppedAfter(step, () => app.rollBack(rollback))
    await expect(recordIn(target)).resolves.toBe(RECORD)
    return { rollback, handoff, before }
  }

  const everyStep: readonly (readonly [string, string, () => Promise<unknown>])[] = [
    ...[...FIRST_STEPS, ...LAST_STEPS].map(
      (step) => [step, 'had no checkout of the submodule', async () => undefined] as const,
    ),
    ...[...MOVING_BACK, ...LAST_STEPS].map(
      (step) =>
        [step, 'had the submodule at an older commit', () => checkOutSubmoduleInTarget()] as const,
    ),
  ]
  it.each(everyStep)(
    'is finished by the next rollback after it quit after "%s" in a target that %s',
    async (step, _target, prepareTarget) => {
      await prepareTarget()
      const { rollback, before } = await quitRollbackAfter(step)

      const app = await startApp()
      await app.rollBack(rollback)

      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A capture reads the checkout: of a new handoff, or of the same one when the Host replays it.
  it(
    'is finished by the next capture, and the handoff sent again then arrives',
    async () => {
      const { handoff, before } = await quitRollbackAfter(
        'Workspace handoff rollback worktree patch',
      )

      const app = await startApp()
      await app.capture({
        projectPath: repository,
        workingPath: target,
        workspaceId: 'after-the-rollback',
        incoming: handoff.snapshotRef,
      })
      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')

      await app.apply(handoff)
      await expect(carried(target)).resolves.toEqual(await carried(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

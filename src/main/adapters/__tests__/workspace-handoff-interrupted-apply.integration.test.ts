import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  everythingIn,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  CHECKED,
  CHECKOUT_MOVED,
  FLAGS_SET,
  HIDDEN_EDITS_WRITTEN,
  RECORD_WRITTEN,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const RECORD = 'refs/worktree/openwaggle/handoff-apply'

/** The steps of the project's own apply, in order. */
const PROJECT_STEPS = [
  RECORD_WRITTEN,
  'Workspace handoff index patch',
  'Workspace handoff worktree patch',
  HIDDEN_EDITS_WRITTEN,
]
/** The steps that follow the submodule's, to the last thing before the record is deleted. */
const LAST_STEPS = [
  'submodule lib handoff index patch',
  'submodule lib handoff worktree patch',
  FLAGS_SET,
  CHECKED,
]
/** The steps of a submodule the target has no checkout of: the apply creates one. */
const CREATING = [
  'Creating the repository of: init',
  'Configuring: config',
  'Fetching the snapshot of: fetch',
  'Reading the snapshot of: cat-file',
  'Checking out: read-tree',
  'Checking out: update-ref',
  'Checking out: symbolic-ref',
]
/** The steps of a submodule the target has checked out at an older commit: the apply moves it. */
const MOVING = ['Fetching the snapshot of: fetch', CHECKOUT_MOVED, 'Checking out: update-ref']

/*
 * An apply writes a checkout in steps: the index, the files, each submodule, the index flags.
 * When the app quit between two of them the target stayed half-written, and the next send found
 * it "dirty" and was refused. The apply now records itself in the checkout before its first
 * write, and whatever opens the checkout next takes it back from that record first.
 */
describe('a Workspace handoff apply that the app quit in the middle of', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  /**
   * The source has a staged file, an edited one, a new one, one edited and marked
   * assume-unchanged, and a submodule with a new commit, a staged file and a new file of its own.
   */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    const { folder } = await addSubmodule({ temporaryRoot, repository })
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'staged.txt'), 'staged\n')
    await git(repository, ['add', 'staged.txt'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
    await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')
    await git(repository, ['update-index', '--assume-unchanged', 'old.txt'])
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited, and Git is not to look\n')
    await commitInSubmodule(folder, 'two\n')
    await fs.writeFile(path.join(folder, 'staged-in-lib.txt'), 'staged\n')
    await git(folder, ['add', 'staged-in-lib.txt'])
    await fs.writeFile(path.join(folder, 'new-in-lib.txt'), 'new\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const checkOutSubmoduleInTarget = () =>
    git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])

  /** What the handoff brings, read the same way in the source and in the target. */
  async function carried(checkout: string) {
    const lib = path.join(checkout, 'lib')
    return {
      status: await statusOf(checkout),
      flags: await git(checkout, ['ls-files', '-v', 'old.txt']),
      hiddenEdit: await fs.readFile(path.join(checkout, 'old.txt'), 'utf8'),
      submoduleCommit: await git(lib, ['rev-parse', 'HEAD']),
      submoduleStatus: await statusOf(lib),
    }
  }

  const recordIn = (checkout: string) =>
    git(checkout, ['for-each-ref', '--format=%(refname)', 'refs/worktree'])

  /** Sends the source's handoff to the target with an app that quits after `step`. */
  async function quitAfter(step: string) {
    const app = await startApp()
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'interrupted',
    })
    const handoff = { projectPath: repository, workingPath: target, ...seed }
    await stoppedAfter(step, () => app.apply(handoff))
    await expect(recordIn(target)).resolves.toBe(RECORD)
    return handoff
  }

  const everyStep: readonly (readonly [string, string, () => Promise<unknown>])[] = [
    ...[...PROJECT_STEPS, ...CREATING, ...LAST_STEPS].map(
      (step) => [step, 'has no checkout of the submodule', async () => undefined] as const,
    ),
    ...[...MOVING, ...LAST_STEPS].map(
      (step) => [step, 'has the submodule at an older commit', checkOutSubmoduleInTarget] as const,
    ),
  ]
  it.each(everyStep)(
    'is taken back and sent again after it quit after "%s" in a target that %s',
    async (step, _target, prepareTarget) => {
      await prepareTarget()
      const before = await everythingIn(target)
      const handoff = await quitAfter(step)

      // The app is started again. Whatever reads the checkout next puts it back first.
      const app = await startApp()
      await app.capture({
        projectPath: repository,
        workingPath: target,
        workspaceId: `after-${String(everyStep.findIndex(([name]) => name === step))}`,
        incoming: handoff.snapshotRef,
      })
      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')

      // And the same handoff, sent again, arrives.
      await app.apply(handoff)
      await expect(carried(target)).resolves.toEqual(await carried(repository))
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The next send of a Session whose worktree was being born goes straight to the apply.
  it(
    'is taken back by the next send, which then applies the pending handoff',
    async () => {
      const handoff = await quitAfter('Workspace handoff worktree patch')
      await expect(statusOf(target)).resolves.not.toBe('')

      const app = await startApp()
      await app.applyPending(repository, target, {
        id: 'workspace-interrupted',
        projectPath: repository,
        kind: 'managed-worktree',
        workingPath: target,
        lifecycleState: 'materializing',
        worktreeBranch: 'existing',
        worktreeBaseRef: null,
        worktreeStartFromOrigin: false,
        handoffSeedRef: handoff.snapshotRef,
        handoffSeedBaseRef: handoff.sourceHead,
        handoffSeedState: 'pending',
      })

      await expect(carried(target)).resolves.toEqual(await carried(repository))
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A handoff into an existing Workspace is rolled back when it cannot be finished.
  it(
    'is taken back by a rollback, which then finds the target already as it was',
    async () => {
      const first = await startApp()
      const source = await first.capture({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'interrupted',
      })
      const targetSeed = await first.capture({
        projectPath: repository,
        workingPath: target,
        workspaceId: 'interrupted-target',
        incoming: source.snapshotRef,
      })
      const before = await everythingIn(target)
      const handoff = await quitAfter('submodule lib handoff worktree patch')

      const app = await startApp()
      await app.rollBack({
        projectPath: repository,
        workingPath: target,
        sourceHead: handoff.sourceHead,
        appliedSnapshotRef: handoff.snapshotRef,
        targetSnapshotRef: targetSeed.snapshotRef,
      })

      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  const notPutBack = (why: string) =>
    `A handoff into the Workspace at ${target} was not finished, and the Workspace could not be put back as it was before that handoff: ${why} Commit or discard what the Workspace holds now, then hand off again.`

  // Only a path that still holds what the handoff wrote is put back.
  it(
    'keeps a file a person wrote since, says so, and is taken back once that file is out of the way',
    async () => {
      const handoff = await quitAfter('Workspace handoff worktree patch')
      const edited = path.join(target, 'src', 'e.txt')
      await fs.writeFile(edited, 'mine\n')

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        notPutBack('its files still differ from the ones it had.'),
      )
      await expect(fs.readFile(edited, 'utf8')).resolves.toBe('mine\n')
      await expect(recordIn(target)).resolves.toBe(RECORD)

      await fs.writeFile(edited, 'one\n')
      await app.apply(handoff)
      await expect(carried(target)).resolves.toEqual(await carried(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The trees of the commit the apply began on say nothing about a checkout that has moved on.
  it(
    'leaves a target a person has committed in since, and refuses the handoff as it would any',
    async () => {
      const handoff = await quitAfter('Workspace handoff worktree patch')
      await git(target, ['add', '--all'])
      await gitAsTester(target, ['commit', '-m', 'mine'])
      const committed = await statusOf(target)

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        'Target Workspace history changed before the handoff state was applied.',
      )

      await expect(statusOf(target)).resolves.toBe(committed)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Taking back a submodule the apply created deletes its folder's files and its repository.
  it(
    'keeps a submodule checkout it created once a person has written a file in it',
    async () => {
      const handoff = await quitAfter('submodule lib handoff worktree patch')
      const mine = path.join(target, 'lib', 'mine.txt')
      await fs.writeFile(mine, 'mine\n')

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        notPutBack('submodule lib holds files or commits the interrupted handoff did not bring.'),
      )
      await expect(fs.readFile(mine, 'utf8')).resolves.toBe('mine\n')

      await fs.rm(mine)
      await app.apply(handoff)
      await expect(carried(target)).resolves.toEqual(await carried(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})

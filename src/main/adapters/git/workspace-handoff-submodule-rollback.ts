import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import {
  readSnapshotLfsObjects,
  readSnapshotSubmodules,
  type SubmoduleEntry,
} from './workspace-handoff-manifest'
import {
  type CarryProgress,
  carryGit,
  planSubmoduleCarries,
  type SubmoduleCarry,
  submodulesCarried,
} from './workspace-handoff-submodule-carry'
import { hiddenBeforeApply } from './workspace-handoff-submodule-hidden'
import { submoduleCarryIsUndone, undoSubmoduleCarries } from './workspace-handoff-submodule-undo'

/**
 * The carry as the apply finished it, with the checkout the target had before in place of the one
 * it has now: the target's own snapshot, taken before the apply, records it.
 */
async function finishedCarry(
  carry: SubmoduleCarry,
  before: SubmoduleEntry | undefined,
  lfsObjects: readonly string[] | undefined,
) {
  const progress: CarryProgress = {
    carry: before
      ? {
          ...carry,
          ...(lfsObjects ? { lfsObjects } : {}),
          target: {
            gitDir: before.gitDir,
            head: before.head,
            headRef: before.headRef,
            dirty: false,
          },
          hidden: await hiddenBeforeApply(carry, before),
        }
      : { ...carry, target: null },
    created: before === undefined,
    moved: before !== undefined && before.head !== carry.entry.head,
    index: true,
    worktree: true,
    hidden: true,
  }
  return progress
}

/** The submodules a handoff carried into a target, and what each was there before. */
export async function planSubmoduleRollback(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly appliedSnapshotRef: string
  readonly targetSnapshotRef: string
}) {
  const [carries, before, copied] = await Promise.all([
    planSubmoduleCarries({ ...input, snapshotRef: input.appliedSnapshotRef }),
    readSnapshotSubmodules(input.projectPath, input.targetSnapshotRef),
    readSnapshotLfsObjects(input.projectPath, input.targetSnapshotRef),
  ])
  const finished = await Promise.all(
    carries.map((carry) =>
      finishedCarry(
        carry,
        before.find((entry) => entry.path === carry.entry.path),
        copied.find((record) => record.submodule === carry.entry.path)?.objects,
      ),
    ),
  )
  return { carries, finished }
}

type SubmoduleRollback = Awaited<ReturnType<typeof planSubmoduleRollback>>

/** Whether every carried submodule is still exactly what the handoff put there. */
export function submodulesStillApplied(rollback: SubmoduleRollback) {
  return submodulesCarried(rollback.carries)
}

/** Whether every carried submodule is already as the target had it before the handoff. */
export async function submodulesRolledBack(rollback: SubmoduleRollback) {
  const differences = await Promise.all(
    rollback.finished.map((progress) => submoduleCarryIsUndone(progress.carry)),
  )
  return differences.every((difference) => difference === null)
}

/**
 * A repository the apply created is deleted by the rollback, so it must hold nothing but what the
 * handoff brought: the snapshot's commits and what the source knew of `origin`. Its reflogs are
 * read too, as before an interrupted apply is taken back: a commit a person made there and
 * stepped back from is reached by nothing else.
 */
async function assertNothingOfItsOwn(carry: SubmoduleCarry) {
  const own = await carryGit(
    carry,
    [
      ...['rev-list', '--all', '--reflog', '--max-count=1'],
      ...['--not', carry.entry.seed.commit, '--remotes'],
    ],
    'Reading the commits of',
  )
  if (own !== '') {
    const target = await namedWorkspace('target', carry.workspace)
    throw new Error(
      `Submodule ${carry.entry.path} has commits of its own in ${target}; rollback kept it.`,
    )
  }
}

/** Throws, before the rollback writes anything, when it would delete a commit of a person's. */
export async function assertSubmodulesCanRollBack(rollback: SubmoduleRollback) {
  await Promise.all(
    rollback.finished
      .filter((progress) => progress.created)
      .map((progress) => assertNothingOfItsOwn(progress.carry)),
  )
}

/** Puts every carried submodule back as the target had it: removed, or at its commit and branch. */
export async function rollBackSubmodules(rollback: SubmoduleRollback) {
  await undoSubmoduleCarries(rollback.finished)
}

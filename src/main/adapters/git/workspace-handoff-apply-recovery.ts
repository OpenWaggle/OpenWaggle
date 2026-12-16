import { createLogger } from '../../logger'
import { runGit } from './run-git'
import {
  clearApplyMarker,
  dropRecordCommand,
  readApplyMarker,
  writerMayBeRunning,
} from './workspace-handoff-apply-marker'
import { undoRefusedApply } from './workspace-handoff-apply-undo'
import { removeLeftoverByteFiles } from './workspace-handoff-byte-files'
import { finishLfsFilesLeftAsPointers } from './workspace-handoff-lfs-recovery'
import { snapshotTrees, workspaceTrees } from './workspace-handoff-git'
import { asGitMutation } from './workspace-handoff-mutation'
import { workspaceFolderName } from './workspace-handoff-submodule-refusal'
import { interruptedCarries } from './workspace-handoff-submodule-recovery'
import { undoSubmoduleCarries } from './workspace-handoff-submodule-undo'

const logger = createLogger('session-workspace-handoff')

interface Checkout {
  readonly projectPath: string
  readonly workingPath: string
}

/*
 * An apply writes a checkout in steps, and the app can stop between two of them. The record the
 * apply leaves while it runs ({@link readApplyMarker}) is then still there, and whatever handles
 * the checkout next takes the apply back first: the same undo a refused apply gets, from the
 * trees the record holds. After it the checkout is as it was before the apply, so the handoff
 * that is tried again, or another one, starts from there.
 */

async function dropRecord(checkout: Checkout, why: string) {
  await clearApplyMarker(checkout.workingPath)
  logger.warn(`Left a Workspace handoff apply that never finished: ${why}`, {
    workingPath: checkout.workingPath,
  })
}

/**
 * A record whose message cannot be read, as one a later version of OpenWaggle wrote, says only
 * the tree the checkout had. A checkout that reads as that tree again is dropped from the record
 * and answers null; any other is refused with what the person can do, since nothing here knows
 * what the apply wrote. Either of the two things asked for ends the refusal: a commit moves HEAD
 * off the record, and discarding makes the checkout read as its tree.
 */
async function unreadableRecord(checkout: Checkout, tree: string | null) {
  const now = await workspaceTrees(checkout.workingPath)
  if (tree !== null && now.indexTree === tree && now.worktreeTree === tree) {
    await dropRecord(checkout, 'its record cannot be read and the checkout is as it was')
    return null
  }
  const workspace = await workspaceFolderName(checkout.workingPath)
  throw new Error(
    `A handoff into ${workspace} was not finished, and this version of OpenWaggle cannot read what it recorded, so it cannot put the Workspace back. Look at the Workspace with "git status", commit or discard what it holds, and hand off again. To keep the Workspace as it is, drop the record: ${dropRecordCommand(checkout.workingPath)}`,
  )
}

/**
 * Takes back an apply that began in the checkout and never finished. The caller holds the
 * repository's mutation lock. Throws, and keeps the record, when the checkout cannot be put back:
 * the next handoff tries again, once the person has committed or discarded what is in the way.
 */
export async function recoverInterruptedApply(checkout: Checkout) {
  const record = await readApplyMarker(checkout.workingPath)
  if (record === null) return
  const head = await runGit(checkout.workingPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (record.head !== null && head.stdout.trim() !== record.head) {
    // Someone has committed or switched branches there since: the checkout is theirs now, and
    // the trees of the commit the apply began on say nothing about what to put back.
    await dropRecord(checkout, 'its checkout has moved on')
    return
  }
  const marker = record.marker ?? (await unreadableRecord(checkout, record.tree))
  if (marker === null) return
  if (await writerMayBeRunning(marker.writer)) {
    // Without the start time, any program that has the number now keeps the record waiting.
    const reused =
      marker.writer?.systemStart === undefined
        ? ' If the OpenWaggle that began it has stopped and its number went to another program, the handoff is taken back once that program ends.'
        : ''
    const workspace = await workspaceFolderName(checkout.workingPath)
    throw new Error(
      `Another OpenWaggle process (number ${String(marker.writer?.pid)}) is writing a handoff into ${workspace}. Hand off again when it has finished.${reused}`,
    )
  }
  try {
    // Submodules first: the project's patches can only remove a submodule's folder once it is empty.
    await undoSubmoduleCarries(await interruptedCarries({ ...checkout, marker }))
    // Before the files are read: a file of ours left among them is not the person's.
    await removeLeftoverByteFiles({ ...checkout, snapshotRef: marker.snapshot })
    // And a file Git wrote as its LFS pointer gets its bytes: the trees read it as whole already.
    await finishLfsFilesLeftAsPointers({
      workingPath: checkout.workingPath,
      trees: [marker.indexTree, marker.worktreeTree, `${marker.snapshot}^`, marker.snapshot],
      hiddenEdits: marker.hiddenEdits,
    })
    // Read after them: a submodule's commit is part of the tree of the project's files.
    const [now, snapshot] = await Promise.all([
      workspaceTrees(checkout.workingPath),
      snapshotTrees(checkout.projectPath, marker.snapshot, 'interrupted handoff'),
    ])
    await undoRefusedApply({
      ...checkout,
      snapshotRef: marker.snapshot,
      before: { indexTree: marker.indexTree, worktreeTree: marker.worktreeTree },
      emptyFolders: marker.emptyFolders,
      hiddenEdits: marker.hiddenEdits,
      flagsBefore: marker.flags,
      applied: {
        // `git apply --cached` writes the index whole or not at all.
        index: now.indexTree !== marker.indexTree,
        // Whole only when every file is the snapshot's; anything less is taken back path by path.
        worktree: now.worktreeTree === snapshot.worktreeTree,
        flags: marker.flags !== null,
      },
      submodules: [],
    })
  } catch (failure) {
    const detail = failure instanceof Error ? failure.message : String(failure)
    const workspace = await workspaceFolderName(checkout.workingPath)
    throw new Error(
      `A handoff into ${workspace} was not finished, and the Workspace could not be put back as it was before that handoff: ${detail} Commit or discard what the Workspace holds now, then hand off again.`,
      { cause: failure },
    )
  }
  await clearApplyMarker(checkout.workingPath)
  logger.info('Took back a Workspace handoff apply that never finished', {
    workingPath: checkout.workingPath,
    snapshot: marker.snapshot,
  })
}

/**
 * The same for a caller that holds no lock, such as a capture: it reads the checkout, so an
 * apply that never finished is taken back before it does. With no record this is one Git child.
 */
export async function recoverInterruptedApplyUnlocked(checkout: Checkout) {
  if ((await readApplyMarker(checkout.workingPath)) === null) return
  // An apply that is running holds the lock; by the time this has it, that apply's record is gone.
  await asGitMutation(checkout.workingPath, () => recoverInterruptedApply(checkout))
}

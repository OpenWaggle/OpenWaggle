import { type EditedFlaggedFile, editedFlaggedFiles } from './workspace-handoff-flagged-files'
import { readIndexFlags } from './workspace-handoff-index-flags'
import { namedWorkspace } from './workspace-handoff-submodule-refusal'

/*
 * A target can hold an edit of its own in a file Git is told not to look at (assume-unchanged,
 * skip-worktree), which no status shows. A handoff gives the target the source's marks. Where
 * the source does not mark the file, the mark comes off, the edit shows, and the target no
 * longer reads as the source does: the handoff was refused by its check after a whole apply, and
 * taken back. Where the source marks the file too, the target kept an edit the source does not
 * have, and the handoff said nothing.
 *
 * Such a file is found before the first write instead, by reading the target's flagged files
 * themselves. The one edit that is no reason to refuse is the one the handoff brings: a file
 * that already holds the bytes the source hides there.
 */

/** A checkout of the target with no change Git shows, and the hidden edits the handoff brings it. */
interface CleanCheckout {
  readonly workingPath: string
  /** The commit it is at: its index holds that commit's files. */
  readonly head: string
  /** The paths of the edits Git is told not to look at that the handoff brings. */
  readonly brought: readonly string[]
}

/** The flagged files of the checkout that hold an edit, whether or not the handoff brings one. */
async function hiddenEditsOfTarget(checkout: Pick<CleanCheckout, 'workingPath' | 'head'>) {
  const flags = await readIndexFlags(checkout.workingPath)
  return editedFlaggedFiles({ workingPath: checkout.workingPath, tree: checkout.head, flags })
}

/** The first of `edited` that the handoff does not bring an edit for. */
export function ownHiddenEdit(edited: readonly EditedFlaggedFile[], brought: readonly string[]) {
  const known = new Set(brought)
  return edited.find((file) => !known.has(file.path))?.path
}

/** Refuses, before the apply writes anything, a file of the target's with a hidden edit of its own. */
export async function assertNoHiddenEditOfItsOwn(checkout: CleanCheckout) {
  const file = ownHiddenEdit(await hiddenEditsOfTarget(checkout), checkout.brought)
  if (file === undefined) return
  const target = await namedWorkspace('target', checkout.workingPath)
  throw new Error(
    `File ${file} has changes in ${target} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard them there first.`,
  )
}

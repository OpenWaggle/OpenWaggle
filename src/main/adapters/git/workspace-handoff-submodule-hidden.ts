import path from 'node:path'
import { type EditedFlaggedFile, editedFlaggedFiles } from './workspace-handoff-flagged-files'
import {
  assertHiddenEditsFitTarget,
  hiddenEditsToWrite,
  planHiddenEdits,
  takeBackHiddenEdits,
  writeHiddenEdits,
} from './workspace-handoff-hidden-edits'
import {
  type IndexFlags,
  planIndexFlags,
  readIndexFlags,
  readSnapshotIndexFlags,
  sameIndexFlags,
  setIndexFlags,
} from './workspace-handoff-index-flags'
import type { SubmoduleEntry } from './workspace-handoff-manifest'
import { ownHiddenEdit } from './workspace-handoff-own-hidden-edits'
import type {
  CarryHidden,
  CarryProgress,
  SubmoduleCarry,
} from './workspace-handoff-submodule-carry'

import { WorkspaceHandoffSubmoduleRefusal } from './workspace-handoff-submodule-refusal'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { treeChanges } from './workspace-handoff-tree-files'

/*
 * What a submodule's own index holds that none of its trees show: the flags of single files
 * (`git add -N`, assume-unchanged, skip-worktree) and the edits to files Git is told not to look
 * at. A handoff carries them inside a submodule as it carries the project's, with the same
 * refusals before its first write, and takes them back the same way.
 */

const NO_FLAGS: IndexFlags = { intentToAdd: [], assumeUnchanged: [], skipWorktree: [] }

/** Whether the checkout in `folder` has a file Git is told not to look at, or to skip. */
export async function hasFilesGitDoesNotLookAt(folder: string) {
  const flags = await readIndexFlags(folder)
  return flags.assumeUnchanged.length > 0 || flags.skipWorktree.length > 0
}

function seedOf(carry: SubmoduleCarry) {
  const { folder } = carry
  return { projectPath: folder, workingPath: folder, snapshotRef: carry.entry.seed.commit }
}

function within(carry: SubmoduleCarry) {
  return `${carry.entry.path}/`
}

/** A folder as one entry of a list of folders Git reads from its environment. */
function listed(folder: string) {
  // Git takes an entry in double quotes whole, with `\` before a quote or a backslash in it.
  return folder.includes(path.delimiter)
    ? `"${folder.replaceAll(/["\\]/gu, String.raw`\$&`)}"`
    : folder
}

/**
 * The paths that differ between the commit the target's checkout is at and the handoff's; null
 * when they cannot be read. The target's repository has the first and the source's has the
 * second, and neither need have both: a shallow source does not have the target's. So Git reads
 * them in the target's repository with the source's objects beside its own, and nothing is
 * fetched or written for it.
 */
async function pathsTheMoveChanges(carry: SubmoduleCarry, before: string) {
  const objects = await submoduleGit(carry.entry.gitDir, [
    ...['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
  ])
  if (objects.code !== 0) return null
  const changes = await treeChanges(carry.folder, before, carry.entry.head, {
    GIT_ALTERNATE_OBJECT_DIRECTORIES: listed(objects.stdout.trim()),
  }).catch(() => null)
  return changes && new Set(changes.map((change) => change.path))
}

/**
 * Refuses a checkout the handoff moves to another commit when a file that commit changes holds
 * an edit of the target's own that Git is told not to look at. Git compares such a file with its
 * index by its size and times alone before it writes over it, and the index has no record of
 * the edit. Where the commits cannot be compared, any such edit is refused.
 */
async function refuseHiddenEditTheMoveChanges(
  carry: SubmoduleCarry,
  edited: readonly EditedFlaggedFile[],
) {
  const { entry } = carry
  const before = carry.target?.head ?? null
  if (before === null || before === entry.head || edited.length === 0) return
  const moved = await pathsTheMoveChanges(carry, before)
  const inTheWay = edited.find((file) => moved === null || moved.has(file.path))
  if (inTheWay === undefined) return
  throw new WorkspaceHandoffSubmoduleRefusal('target-has-hidden-edit', entry.path, {
    target: carry.workspace,
    file: inTheWay.path,
  })
}

/**
 * Reads what the target's checkout of one submodule holds that no tree shows, and refuses a file
 * there that would lose an edit of its own or is not on disk. This is before the apply's first
 * write, so the snapshot is read in the source's repository, and the checkout may still be at
 * its own commit.
 */
async function readHidden(carry: SubmoduleCarry) {
  const { entry, target } = carry
  if (target === null) return carry
  const edits = await planHiddenEdits({
    ...seedOf(carry),
    projectPath: entry.gitDir,
    ...(target.head !== null && target.head !== entry.head ? { checkedOutAt: target.head } : {}),
  })
  assertHiddenEditsFitTarget(edits, carry.workspace, within(carry))
  const flags = await readIndexFlags(carry.folder)
  // The checkout is clean, so its index is at its HEAD.
  const edited =
    target.head === null
      ? []
      : await editedFlaggedFiles({ workingPath: carry.folder, tree: target.head, flags })
  await refuseHiddenEditTheMoveChanges(carry, edited)
  // Any other edit of the target's own would show once the checkout has the source's marks.
  const own = ownHiddenEdit(
    edited,
    edits.map((edit) => edit.path),
  )
  if (own !== undefined) {
    throw new WorkspaceHandoffSubmoduleRefusal('target-has-own-hidden-edit', entry.path, {
      target: carry.workspace,
      file: own,
    })
  }
  const hidden: CarryHidden = { flags, edits: hiddenEditsToWrite(edits).map((edit) => edit.path) }
  return { ...carry, hidden }
}

/** Each carry with what its checkout in the target holds that no tree shows; see `readHidden`. */
export function carriesWithHidden(carries: readonly SubmoduleCarry[]) {
  return Promise.all(carries.map(readHidden))
}

/**
 * Gives the submodule's checkout, which is at the handoff's commit with its index and files, the
 * edits Git is told not to look at, and then the snapshot's index flags.
 */
export async function carryHidden(progress: CarryProgress) {
  const { carry } = progress
  const seed = seedOf(carry)
  const [edits, flags] = await Promise.all([planHiddenEdits(seed), planIndexFlags(seed)])
  // Read again now that the checkout is at the handoff's commit: nothing has been written yet.
  assertHiddenEditsFitTarget(edits, carry.workspace, within(carry))
  progress.hidden = true
  await writeHiddenEdits(carry.folder, edits)
  if (flags) await setIndexFlags(carry.folder, flags.before, flags.wanted)
}

/**
 * Takes back what {@link carryHidden} did in a checkout the target already had: its flags, then
 * each file that still holds the bytes the handoff wrote, as a checkout of the handoff's commit
 * writes it. The submodule's patches are taken back after this.
 */
export async function takeBackHidden(carry: SubmoduleCarry) {
  const { hidden } = carry
  if (hidden === undefined) return
  await setIndexFlags(carry.folder, await readIndexFlags(carry.folder), hidden.flags)
  await takeBackHiddenEdits({ ...seedOf(carry), before: carry.entry.head, written: hidden.edits })
}

/** Whether the checkout is back to what `carry.hidden` records of it. */
export async function hiddenIsBack(carry: SubmoduleCarry) {
  const { hidden } = carry
  if (hidden === undefined) return true
  if (!sameIndexFlags(await readIndexFlags(carry.folder), hidden.flags)) return false
  if (hidden.edits.length === 0) return true
  const written = new Set(hidden.edits)
  const held = await planHiddenEdits(seedOf(carry))
  return !held.some((edit) => edit.holds === 'bytes' && written.has(edit.path))
}

/**
 * What a checkout the target had before a finished apply held that no tree shows: the flags its
 * own snapshot records, and as the handoff's edits the files that hold the handoff's bytes now
 * and did not before.
 */
export async function hiddenBeforeApply(carry: SubmoduleCarry, before: SubmoduleEntry) {
  const own = before.seed
    ? { projectPath: carry.folder, workingPath: carry.folder, snapshotRef: before.seed.commit }
    : null
  const [brought, kept, flags] = await Promise.all([
    planHiddenEdits(seedOf(carry)),
    own ? planHiddenEdits(own) : [],
    own ? readSnapshotIndexFlags(carry.folder, own.snapshotRef) : null,
  ])
  const ownBytes = new Map(kept.map((edit) => [edit.path, edit.bytes]))
  const hidden: CarryHidden = {
    flags: flags ?? NO_FLAGS,
    edits: brought
      .filter((edit) => edit.holds === 'bytes' && ownBytes.get(edit.path) !== edit.bytes)
      .map((edit) => edit.path),
  }
  return hidden
}

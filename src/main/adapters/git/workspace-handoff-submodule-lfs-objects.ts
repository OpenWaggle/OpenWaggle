import {
  bringLfsObjects,
  lfsObjectsToBring,
  removeLfsObjects,
} from './workspace-handoff-lfs-objects'
import { lfsObjectsStillNamed } from './workspace-handoff-lfs-named'
import { planSubmoduleCarries, type SubmoduleCarry } from './workspace-handoff-submodule-carry'

/*
 * A carry copies the bytes of the submodule's LFS files into the submodule's repository in the
 * target. In a repository the carry creates they go when the repository is removed. In one the
 * target already had they stayed after the handoff was taken back, and nothing there named them.
 *
 * So the names of the objects a carry copies into a repository the target has are read before
 * the first write and recorded: with the apply's own record, for a refusal and for an apply the
 * app quit in, and in the target's snapshot, for a rollback. Taking the handoff back removes the
 * objects by those names, and no other, and keeps one the repository still names.
 */

/** The trees whose LFS files a carry writes: the commit's, the snapshot's index and its files. */
function treesOf(carry: SubmoduleCarry) {
  const { entry } = carry
  return [entry.head, `${entry.seed.commit}^`, entry.seed.commit]
}

function between(carry: SubmoduleCarry) {
  return { from: carry.entry.gitDir, into: carry.folder, trees: treesOf(carry) }
}

/** Copies the LFS objects of one carry from the source's repository of the submodule. */
export function bringLfsObjectsOf(carry: SubmoduleCarry) {
  return bringLfsObjects(between(carry))
}

async function withLfsObjects(carry: SubmoduleCarry) {
  // A repository the carry creates is removed whole: nothing in it is named.
  if (carry.target === null) return carry
  const { needed } = await lfsObjectsToBring(between(carry))
  if (needed.length === 0) return carry
  const named: SubmoduleCarry = { ...carry, lfsObjects: needed.map((pointer) => pointer.id) }
  return named
}

/**
 * Each carry with the names of the LFS objects it will copy into a repository the target already
 * has, which does not have them. Read before the apply writes.
 */
export function carriesWithLfsObjects(carries: readonly SubmoduleCarry[]) {
  return Promise.all(carries.map(withLfsObjects))
}

/**
 * Removes the LFS objects a carry copied into a repository the target already had, but for the
 * ones something there still names ({@link lfsObjectsStillNamed}): a stash, a commit, a staged
 * file. Where that cannot be read, none is removed.
 */
export async function removeCopiedLfsObjects(carry: SubmoduleCarry) {
  if (carry.target === null || carry.lfsObjects === undefined) return
  const named = await lfsObjectsStillNamed(carry.folder, carry.lfsObjects).catch(() => null)
  if (named === null) return
  await removeLfsObjects(
    carry.folder,
    carry.lfsObjects.filter((name) => !named.has(name)),
  )
}

/**
 * What a target's snapshot records for its rollback: by submodule, the LFS objects the handoff
 * `incoming` will copy into the repository the target has of it.
 */
export async function lfsObjectsOfIncomingHandoff(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly incoming: string
}) {
  const planned = await planSubmoduleCarries({ ...input, snapshotRef: input.incoming })
  // A source that cannot be read is the apply's to refuse, by its own sentence: nothing is named.
  const carries = await Promise.all(
    planned.map((carry) => withLfsObjects(carry).catch(() => carry)),
  )
  return carries.flatMap((carry) =>
    carry.lfsObjects ? [{ submodule: carry.entry.path, objects: carry.lfsObjects }] : [],
  )
}

import path from 'node:path'
import { deletionsToMakeFirst } from './workspace-handoff-case-renames'
import { writeSnapshotBytes } from './workspace-handoff-file-bytes'
import { applyTreeDelta } from './workspace-handoff-git'
import { writeLfsFiles } from './workspace-handoff-lfs'
import { holdsLinksAsFiles, splitLinkChanges, touchesLink } from './workspace-handoff-symlink-files'
import {
  checkOutFromTree,
  type TreeChange,
  treeChanges,
  treeWithout,
  writesRegularFile,
} from './workspace-handoff-tree-files'

const ATTRIBUTES_FILE = '.gitattributes'

interface Delta {
  readonly projectPath: string
  readonly workingPath: string
  readonly from: string
  readonly to: string
  readonly operation: string
}

/** A delta whose `to` is the files of the snapshot `bytesOf`, when it is one's. */
interface SnapshotDelta extends Delta {
  readonly bytesOf?: string
}

function isAttributesFile(change: TreeChange) {
  return path.posix.basename(change.path) === ATTRIBUTES_FILE
}

/**
 * The patch of `delta` for `changes`. A deletion the disk needs before the rest (a rename that
 * only changes case, on a disk that ignores case) goes in a patch of its own first; that patch is
 * reversed when the second one is refused, so a refusal still leaves the files as they were.
 */
async function applyFilePatch(delta: Delta, changes: readonly TreeChange[]) {
  if (changes.length === 0) return
  const first = await deletionsToMakeFirst(delta.workingPath, changes)
  if (first.length === 0) {
    await applyTreeDelta({ ...delta, cached: false })
    return
  }
  const removed = await treeWithout(
    delta.projectPath,
    delta.from,
    first.map((change) => change.path),
  )
  await applyTreeDelta({ ...delta, to: removed, cached: false })
  try {
    await applyTreeDelta({ ...delta, from: removed, cached: false })
  } catch (error) {
    await applyTreeDelta({ ...delta, from: removed, to: delta.from, cached: false })
    throw error
  }
}

/** The patch of `delta`, without the link changes a checkout that holds links as files needs. */
async function applyPatch(delta: Delta, changes: readonly TreeChange[]) {
  if (!changes.some(touchesLink) || !(await holdsLinksAsFiles(delta.workingPath))) {
    await applyFilePatch(delta, changes)
    return
  }
  const links = await splitLinkChanges({ ...delta, changes })
  await applyFilePatch(
    { ...delta, from: links.from, to: links.to },
    changes.filter((change) => !touchesLink(change)),
  )
  await links.write()
}

/**
 * Brings a checkout's files from tree `from` to tree `to`.
 *
 * `git apply` reads each file it changes, and writes it, under the attributes the checkout had
 * when the patch started. That is right for reading: the files were written under them. It is
 * wrong for writing when the same patch changes a `.gitattributes`: a new file missed its filter,
 * its line endings or its encoding, and an edited one kept the form of a rule that is gone. So
 * when a `.gitattributes` is among the changes, every file the patch wrote is written again as a
 * checkout of `to` writes it, with the attributes that are there now.
 *
 * Then each file kept with Git LFS gets its bytes from the repository's own LFS folder, and last
 * each file written gets the bytes the snapshot `bytesOf` keeps for it, which are the ones its
 * checkout had on disk.
 */
export async function applyWorktreeDelta(delta: SnapshotDelta) {
  const changes = await treeChanges(delta.projectPath, delta.from, delta.to)
  if (changes.length === 0) return
  await applyPatch(delta, changes)
  const written = changes.filter(writesRegularFile)
  if (changes.some(isAttributesFile)) {
    await checkOutFromTree(
      delta.workingPath,
      delta.to,
      written.map((change) => change.path),
    )
  }
  // Git wrote the files kept with LFS as their pointers, so that nothing was downloaded.
  await writeLfsFiles(
    delta.workingPath,
    written.map((change) => ({ path: change.path, blob: change.newObject })),
  )
  if (delta.bytesOf === undefined) return
  await writeSnapshotBytes({ ...delta, bytesOf: delta.bytesOf, changes })
}

import { removeEmptyFolder } from './platform-files'
import { platformPath } from '../../platform/platform-services'
import { runGit } from './run-git'
import {
  checkOutFromTree,
  hashFiles,
  SYMLINK_MODE,
  type TreeChange,
  treeWithout,
} from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/**
 * A checkout with `core.symlinks=false` holds each symbolic link as a plain file with the link's
 * text. `git apply` reads such a file by what the disk says, a plain file, and refuses the patch
 * of a link with "wrong type". So there the handoff writes a link's change itself.
 */
export async function holdsLinksAsFiles(workingPath: string) {
  const symlinks = await runGit(workingPath, ['config', '--type=bool', '--get', 'core.symlinks'])
  return symlinks.code === 0 && symlinks.stdout.trim() === 'false'
}

export function touchesLink(change: TreeChange) {
  return change.oldMode === SYMLINK_MODE || change.newMode === SYMLINK_MODE
}

/** A path with a line break cannot be named to `hash-object --stdin-paths`. */
function nameable(change: TreeChange) {
  return !change.path.includes('\n')
}

async function existsOnDisk(workingPath: string, change: TreeChange) {
  return withFileSystem((fs) => fs.lstat(platformPath().join(workingPath, change.path))).then(
    () => true,
    () => false,
  )
}

function refusal(operation: string, change: TreeChange, why: string) {
  return new Error(`Applying ${operation} failed: error: ${change.path}: ${why}`)
}

/**
 * Refuses, before any write, a link change whose file in the target is not what the patch starts
 * from, as `git apply` refuses any other file.
 */
async function assertLinksAtBase(input: {
  readonly workingPath: string
  readonly operation: string
  readonly links: readonly TreeChange[]
}) {
  const unnameable = input.links.find((change) => !nameable(change))
  if (unnameable) throw refusal(input.operation, unnameable, 'its name holds a line break')
  const onDisk = await Promise.all(
    input.links.map((change) => existsOnDisk(input.workingPath, change)),
  )
  const inTheWay = input.links.find((change, index) => change.status === 'A' && onDisk[index])
  if (inTheWay) throw refusal(input.operation, inTheWay, 'already exists in working directory')
  const absent = input.links.find((change, index) => change.status !== 'A' && !onDisk[index])
  if (absent) throw refusal(input.operation, absent, 'No such file or directory')
  const held = input.links.filter((change) => change.status !== 'A')
  const asLinks = held.filter((change) => change.oldMode === SYMLINK_MODE)
  const asFiles = held.filter((change) => change.oldMode !== SYMLINK_MODE)
  const [linkObjects, fileObjects] = await Promise.all([
    hashFiles(
      input.workingPath,
      asLinks.map((change) => change.path),
      { raw: true },
    ),
    hashFiles(
      input.workingPath,
      asFiles.map((change) => change.path),
      { raw: false },
    ),
  ])
  const changed =
    asLinks.find((change, index) => linkObjects[index] !== change.oldObject) ??
    asFiles.find((change, index) => fileObjects[index] !== change.oldObject)
  if (changed) throw refusal(input.operation, changed, 'patch does not apply')
}

/** Removes a file and the folders it leaves empty, as `git apply` does. */
export async function removeWithEmptyFolders(workingPath: string, relativePath: string) {
  await withFileSystem((fs) =>
    fs.remove(platformPath().join(workingPath, relativePath), { force: true }),
  )
  let folder = platformPath().dirname(relativePath)
  while (folder !== '.' && folder !== platformPath().sep) {
    const removed = await withFileSystem((fs) =>
      removeEmptyFolder(fs, platformPath().join(workingPath, folder)),
    ).then(
      () => true,
      () => false,
    )
    if (!removed) return
    folder = platformPath().dirname(folder)
  }
}

/**
 * Takes the link changes out of a patch for a checkout that holds links as files. Answers the two
 * trees without them and `write`, which makes those changes once the patch is applied.
 */
export async function splitLinkChanges(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly from: string
  readonly to: string
  readonly operation: string
  readonly changes: readonly TreeChange[]
}) {
  const links = input.changes.filter(touchesLink)
  await assertLinksAtBase({ ...input, links })
  const paths = links.map((change) => change.path)
  const [from, to] = await Promise.all([
    treeWithout(input.projectPath, input.from, paths),
    treeWithout(input.projectPath, input.to, paths),
  ])
  return {
    from,
    to,
    async write() {
      for (const removed of links.filter((change) => change.status === 'D')) {
        await removeWithEmptyFolders(input.workingPath, removed.path)
      }
      await checkOutFromTree(
        input.workingPath,
        input.to,
        links.filter((change) => change.status !== 'D').map((change) => change.path),
      )
    },
  }
}

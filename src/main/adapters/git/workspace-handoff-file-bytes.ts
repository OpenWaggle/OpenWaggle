import { chmod, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { runGit } from './run-git'
import {
  requiredGit,
  SNAPSHOT_INDEX_SUBJECT,
  snapshotCommit,
  type Trees,
} from './workspace-handoff-git'
import { indexFlagsRecord, readIndexFlags } from './workspace-handoff-index-flags'
import {
  checkoutTop,
  hashFiles,
  type TreeChange,
  treeChanges,
  treeWith,
  writesRegularFile,
} from './workspace-handoff-tree-files'

/*
 * A snapshot's trees hold each file as Git stores it. A checkout of them is not always the bytes
 * the source had on disk: a file with CRLF line endings under `text=auto` is stored with LF, an
 * expanded `$Id$` is stored collapsed, a filter's two directions need not undo each other. So a
 * snapshot also keeps the bytes of every changed and new file as they were on disk, and the apply
 * writes those. The source's files are not read at apply time: a deferred apply runs after they
 * have changed.
 */

const SNAPSHOT_FILES_SUBJECT = 'openwaggle-workspace-handoff-files'
const PERMISSION_BITS = 0o7777

/** A regular file the handoff writes, with a name `hash-object --stdin-paths` can take. */
function carriesBytes(change: TreeChange) {
  return writesRegularFile(change) && !change.path.includes('\n')
}

/**
 * The checkout's worktree tree with every changed and new file as its bytes are on disk, where
 * those differ from what Git stores for it.
 */
async function sourceBytesTree(workingPath: string, head: string, worktreeTree: string) {
  const changed = (await treeChanges(workingPath, head, worktreeTree)).filter(carriesBytes)
  const onDisk = await hashFiles(
    workingPath,
    changed.map((change) => change.path),
    { raw: true, write: true },
  )
  const kept = changed.flatMap((change, index) => {
    const object = onDisk[index]
    if (!object || object === change.newObject) return []
    return [{ mode: change.newMode, object, path: change.path }]
  })
  return kept.length === 0 ? worktreeTree : treeWith(workingPath, worktreeTree, kept)
}

/**
 * The commits of a snapshot of a checkout at `head`, and the last of them, which a ref keeps: the
 * index on `head`, then the files on the index. The files' commit has a second parent whose tree
 * is {@link sourceBytesTree}, and whose message records the index's flags.
 */
export async function snapshotCommits(input: {
  readonly workingPath: string
  readonly head: string
  readonly trees: Trees
  readonly message: string
  readonly label: string
}) {
  const { workingPath } = input
  const index = await snapshotCommit({
    workingPath,
    tree: input.trees.indexTree,
    parents: [input.head],
    message: SNAPSHOT_INDEX_SUBJECT,
    operation: `Creating ${input.label} index handoff snapshot`,
  })
  const files = await snapshotCommit({
    workingPath,
    tree: await sourceBytesTree(workingPath, input.head, input.trees.worktreeTree),
    parents: [index],
    message: `${SNAPSHOT_FILES_SUBJECT}\n\n${indexFlagsRecord(await readIndexFlags(workingPath))}`,
    operation: `Keeping the files of the ${input.label} handoff snapshot`,
  })
  return snapshotCommit({
    workingPath,
    tree: input.trees.worktreeTree,
    parents: [index, files],
    message: input.message,
    operation: `Creating ${input.label} handoff snapshot`,
  })
}

/** Puts the bytes of `blob` at `relativePath`, keeping the file's permissions. */
async function writeBlob(top: string, relativePath: string, blob: string) {
  const destination = path.join(top, relativePath)
  // Git writes the blob, unfiltered, to a new file in the top folder and answers its name.
  const scratch = path.join(top, await requiredGit(top, ['unpack-file', blob], 'Writing a file'))
  try {
    await chmod(scratch, (await stat(destination)).mode & PERMISSION_BITS)
    await rename(scratch, destination)
  } catch (error) {
    await rm(scratch, { force: true })
    throw error
  }
}

/**
 * Gives the files a patch to the snapshot `bytesOf` wrote the bytes that snapshot keeps for them.
 * It keeps them for the files that had changed in its checkout; any other file the patch wrote
 * stays as a checkout writes it, which is how that checkout held it. A snapshot taken before the
 * bytes were kept has none.
 */
export async function writeSnapshotBytes(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly bytesOf: string
  readonly changes: readonly TreeChange[]
}) {
  const { projectPath, bytesOf } = input
  const kept = await runGit(projectPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${bytesOf}^2^{tree}`,
  ])
  if (kept.code !== 0) return
  const captured = await treeChanges(projectPath, `${bytesOf}^^`, bytesOf)
  const changedInSource = new Set(captured.map((change) => change.path))
  const written = input.changes.filter(
    (change) => carriesBytes(change) && changedInSource.has(change.path),
  )
  if (written.length === 0) return
  const [differing, onDisk, top] = await Promise.all([
    treeChanges(projectPath, bytesOf, kept.stdout.trim()),
    hashFiles(
      input.workingPath,
      written.map((change) => change.path),
      { raw: true },
    ),
    checkoutTop(input.workingPath),
  ])
  const bytes = new Map(differing.map((change) => [change.path, change.newObject]))
  for (const [index, change] of written.entries()) {
    const wanted = bytes.get(change.path) ?? change.newObject
    if (onDisk[index] !== wanted) await writeBlob(top, change.path, wanted)
  }
}

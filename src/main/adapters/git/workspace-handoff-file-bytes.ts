import { readlink } from 'node:fs/promises'
import path from 'node:path'
import { runGit } from './run-git'
import { writeBlobs } from './workspace-handoff-byte-files'
import { diskEntries, isMode } from './workspace-handoff-disk-entries'
import { SNAPSHOT_INDEX_SUBJECT, snapshotCommit, type Trees } from './workspace-handoff-git'
import { type IndexFlags, indexFlagsRecord, readIndexFlags } from './workspace-handoff-index-flags'
import {
  checkoutTop,
  filesAndLinksOf,
  hashFiles,
  PLAIN_MODE,
  SYMLINK_MODE,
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
 *
 * It keeps, too, the bytes of a file a person edited and told Git not to look at
 * (assume-unchanged, skip-worktree): no tree shows that edit, and it is the person's work.
 */

const SNAPSHOT_FILES_SUBJECT = 'openwaggle-workspace-handoff-files'

/** A regular file the handoff writes, with a name `hash-object --stdin-paths` can take. */
function carriesBytes(change: TreeChange) {
  return writesRegularFile(change) && !change.path.includes('\n')
}

/** The object of a symbolic link's text, kept in the repository. */
async function keepLinkText(workingPath: string, top: string, name: string) {
  const kept = await runGit(workingPath, ['hash-object', '-w', '--stdin'], {
    input: await readlink(path.join(top, name)),
  })
  if (kept.code !== 0) throw new Error(`Keeping a link's text failed: ${kept.stderr.trim()}`)
  return kept.stdout.trim()
}

/**
 * The files Git is told not to look at (assume-unchanged, skip-worktree) that are on disk and are
 * not what a checkout of `tree` writes, each as an entry of what the disk holds: other bytes,
 * another mode, a symbolic link where a file was or the other way round. The patch does not
 * write them: `patched` are the files it does write, whose bytes are kept already. A file that is
 * not on disk, as a sparse checkout leaves it, has nothing to keep.
 */
async function hiddenEdits(input: {
  readonly workingPath: string
  readonly tree: string
  readonly flags: IndexFlags
  readonly patched: ReadonlySet<string>
}) {
  const { workingPath } = input
  const names = [...new Set([...input.flags.assumeUnchanged, ...input.flags.skipWorktree])].filter(
    (name) => !input.patched.has(name),
  )
  if (names.length === 0) return []
  const [stored, onDisk] = await Promise.all([
    filesAndLinksOf(workingPath, input.tree),
    diskEntries(workingPath, names, input.tree),
  ])
  const edited = names.flatMap((name, index) => {
    const entry = stored.get(name)
    const found = onDisk[index]
    if (entry === undefined || found === null || found === undefined || found === 'other') return []
    if (isMode(found.mode, entry.mode) && found.stored === entry.object) return []
    // A checkout that does not track modes holds a file under the mode Git stores for it.
    const mode = found.mode ?? (entry.mode === SYMLINK_MODE ? PLAIN_MODE : entry.mode)
    return [{ path: name, mode }]
  })
  const unnameable = edited.find((edit) => edit.path.includes('\n'))
  if (unnameable) {
    throw new Error(
      `File ${JSON.stringify(unnameable.path)} in ${workingPath} has changes that Git is told not to look at (assume-unchanged or skip-worktree), and its name holds a line break, which a handoff cannot carry. Rename the file, or commit or discard its changes, then hand off again.`,
    )
  }
  const top = await checkoutTop(workingPath)
  const files = edited.filter((edit) => edit.mode !== SYMLINK_MODE)
  const [bytes, texts] = await Promise.all([
    hashFiles(
      workingPath,
      files.map((edit) => edit.path),
      { raw: true, write: true },
    ),
    Promise.all(
      edited
        .filter((edit) => edit.mode === SYMLINK_MODE)
        .map(async (edit) => [edit.path, await keepLinkText(workingPath, top, edit.path)] as const),
    ),
  ])
  const objects = new Map([
    ...files.map((edit, index) => [edit.path, bytes[index]] as const),
    ...texts,
  ])
  return edited.flatMap((edit) => {
    const object = objects.get(edit.path)
    return object ? [{ mode: edit.mode, object, path: edit.path }] : []
  })
}

/**
 * The checkout's worktree tree with every changed and new file as its bytes are on disk, where
 * those differ from what Git stores for it, and with the bytes of `hidden`.
 */
async function sourceBytesTree(
  workingPath: string,
  trees: { readonly head: string; readonly worktreeTree: string },
  flags: IndexFlags | null,
) {
  const changes = await treeChanges(workingPath, trees.head, trees.worktreeTree)
  const changed = changes.filter(carriesBytes)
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
  const hidden =
    flags === null
      ? []
      : await hiddenEdits({
          workingPath,
          tree: trees.worktreeTree,
          flags,
          patched: new Set(changes.map((change) => change.path)),
        })
  const entries = [...kept, ...hidden]
  return entries.length === 0
    ? trees.worktreeTree
    : treeWith(workingPath, trees.worktreeTree, entries)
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
  /** Keep the bytes of the files Git is told not to look at: the apply carries their flags too. */
  readonly withHiddenEdits: boolean
}) {
  const { workingPath } = input
  const [flags, index] = await Promise.all([
    readIndexFlags(workingPath),
    snapshotCommit({
      workingPath,
      tree: input.trees.indexTree,
      parents: [input.head],
      message: SNAPSHOT_INDEX_SUBJECT,
      operation: `Creating ${input.label} index handoff snapshot`,
    }),
  ])
  const files = await snapshotCommit({
    workingPath,
    tree: await sourceBytesTree(
      workingPath,
      { head: input.head, worktreeTree: input.trees.worktreeTree },
      input.withHiddenEdits ? flags : null,
    ),
    parents: [index],
    message: `${SNAPSHOT_FILES_SUBJECT}\n\n${indexFlagsRecord(flags)}`,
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
  const [differing, onDisk] = await Promise.all([
    treeChanges(projectPath, bytesOf, kept.stdout.trim()),
    hashFiles(
      input.workingPath,
      written.map((change) => change.path),
      { raw: true },
    ),
  ])
  const bytes = new Map(differing.map((change) => [change.path, change.newObject]))
  await writeBlobs(
    input.workingPath,
    written
      .map((change) => ({ path: change.path, blob: bytes.get(change.path) ?? change.newObject }))
      .filter((file, index) => onDisk[index] !== file.blob),
  )
}

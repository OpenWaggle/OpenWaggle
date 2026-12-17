import { type FileKind, writeBlobs } from './workspace-handoff-byte-files'
import { diskEntries, isMode, objectAs } from './workspace-handoff-disk-entries'
import { readSnapshotIndexFlags } from './workspace-handoff-index-flags'
import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import { checkOutFilesFromTree } from './workspace-handoff-lfs'
import {
  checkoutTop,
  EXECUTABLE_MODE,
  filesAndLinksOf,
  PLAIN_MODE,
  SYMLINK_MODE,
  treeChanges,
} from './workspace-handoff-tree-files'

/*
 * A file a person edited and marked assume-unchanged or skip-worktree reads as unchanged, so no
 * tree and no patch of a handoff holds the edit. The flag says Git should not look at the file,
 * not that its bytes do not matter: without them the target had the flag and the committed file,
 * and the edit stayed behind in the source without a word. A snapshot keeps those bytes with the
 * bytes of its changed files, and the apply writes them. What a handoff compares stays what Git
 * reads, in the source and in the target alike.
 */

const KIND_OF_MODE: ReadonlyMap<string, FileKind> = new Map([
  [PLAIN_MODE, 'plain'],
  [EXECUTABLE_MODE, 'executable'],
  [SYMLINK_MODE, 'link'],
])

/** One hidden edit a snapshot keeps, and what the checkout holds at its path. */
interface HiddenEdit {
  readonly path: string
  /** The object of the bytes the source had on disk; for a symbolic link, of its text. */
  readonly bytes: string
  /** What the source had there, as a tree names it: a plain or executable file, or a link. */
  readonly mode: string
  /**
   * `bytes`: those bytes. `checkout`: what a checkout writes there. `nothing`: no file, as a
   * sparse checkout leaves it. `other`: anything else, which is an edit of the checkout's own.
   */
  readonly holds: 'bytes' | 'checkout' | 'nothing' | 'other'
}

interface Snapshot {
  /** A folder of the repository that has the snapshot. */
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
}

/**
 * The hidden edits `snapshotRef` keeps, each with what `workingPath` holds at its path.
 *
 * `checkedOutAt` is for a checkout that is not at the snapshot's commit yet, a submodule the
 * apply is about to move: a commit of its own repository, whose files are then what "a checkout
 * writes there". A file that commit does not have is one the move brings.
 */
export async function planHiddenEdits(input: Snapshot & { readonly checkedOutAt?: string }) {
  const { projectPath, snapshotRef } = input
  // The flags are in the commit that keeps the bytes: a snapshot without one has neither.
  const flags = await readSnapshotIndexFlags(projectPath, snapshotRef)
  const flagged = new Set([...(flags?.assumeUnchanged ?? []), ...(flags?.skipWorktree ?? [])])
  if (flagged.size === 0) return []
  const [kept, patched] = await Promise.all([
    treeChanges(projectPath, snapshotRef, `${snapshotRef}^2`),
    treeChanges(projectPath, `${snapshotRef}^^`, snapshotRef),
  ])
  // A flagged file the patch writes gets its bytes with the other files the patch writes.
  const written = new Set(patched.map((change) => change.path))
  // Modified, or retyped: a file where a link was, or a link where a file was.
  const edits = kept.filter(
    (change) =>
      (change.status === 'M' || change.status === 'T') &&
      flagged.has(change.path) &&
      !written.has(change.path),
  )
  if (edits.length === 0) return []
  const [onDisk, there] = await Promise.all([
    diskEntries(
      input.workingPath,
      edits.map((edit) => edit.path),
      edits[0]?.newObject ?? '',
    ),
    input.checkedOutAt === undefined
      ? null
      : filesAndLinksOf(await checkoutTop(input.workingPath), input.checkedOutAt),
  ])
  const checkedOut = (edit: (typeof edits)[number]) =>
    there === null ? { mode: edit.oldMode, object: edit.oldObject } : there.get(edit.path)
  const holds = (edit: (typeof edits)[number], index: number) => {
    const found = onDisk[index]
    const written = checkedOut(edit)
    if (found === null || found === undefined) return written === undefined ? 'checkout' : 'nothing'
    if (found === 'other') return 'other'
    if (isMode(found, edit.newMode) && found.raw === edit.newObject) return 'bytes'
    const asWritten =
      written !== undefined &&
      isMode(found, written.mode) &&
      objectAs(found, written.mode) === written.object
    return asWritten ? 'checkout' : 'other'
  }
  return edits.map((edit, index) => {
    const planned: HiddenEdit = {
      path: edit.path,
      bytes: edit.newObject,
      mode: edit.newMode,
      holds: holds(edit, index),
    }
    return planned
  })
}

/** Whether the checkout already holds every hidden edit the snapshot keeps. */
export function hiddenEditsInPlace(edits: readonly HiddenEdit[]) {
  return edits.every((edit) => edit.holds === 'bytes')
}

/** The hidden edits the apply writes: the files that hold what a checkout wrote there. */
export function hiddenEditsToWrite(edits: readonly HiddenEdit[]) {
  return edits.filter((edit) => edit.holds === 'checkout')
}

/**
 * Refuses, before the apply writes anything, a target whose file would lose an edit of its own
 * that Git does not show, or that has no file where the handoff brings one.
 */
export async function assertHiddenEditsFitTarget(
  edits: readonly HiddenEdit[],
  workingPath: string,
  /** The submodule the files are in, as a path from the Workspace's top that ends with `/`. */
  within = '',
) {
  const target = await namedWorkspace('target', workingPath)
  const missing = edits.find((edit) => edit.holds === 'nothing')
  if (missing) {
    throw new Error(
      `File ${within}${missing.path} is not on disk in ${target}, and the handoff brings changes to it that Git is told not to look at (assume-unchanged or skip-worktree). Check the file out there first.`,
    )
  }
  const own = edits.find((edit) => edit.holds === 'other')
  if (own) {
    throw new Error(
      `File ${within}${own.path} has changes in ${target} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings other changes to it. Commit or discard the ones there first.`,
    )
  }
}

/** Writes the source's bytes over the files that hold what a checkout wrote. */
export async function writeHiddenEdits(workingPath: string, edits: readonly HiddenEdit[]) {
  await writeBlobs(
    workingPath,
    hiddenEditsToWrite(edits).map((edit) => ({
      path: edit.path,
      blob: edit.bytes,
      kind: KIND_OF_MODE.get(edit.mode) ?? 'plain',
    })),
  )
}

/**
 * Puts back the files among `written` that still hold the bytes the handoff wrote there, as a
 * checkout of `before` writes them. A file someone has written since is left.
 */
export async function takeBackHiddenEdits(
  input: Snapshot & { readonly before: string; readonly written: readonly string[] },
) {
  if (input.written.length === 0) return
  const written = new Set(input.written)
  const held = (await planHiddenEdits(input)).filter(
    (edit) => edit.holds === 'bytes' && written.has(edit.path),
  )
  await checkOutFilesFromTree(
    input.workingPath,
    input.before,
    held.map((edit) => edit.path),
  )
}

import { makesLinks, readsModes } from './workspace-handoff-disk-entries'
import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import {
  EXECUTABLE_MODE,
  filesAndLinksOf,
  SYMLINK_MODE,
  treeChanges,
} from './workspace-handoff-tree-files'

/*
 * A checkout with `core.symlinks` off makes no symbolic links, and one with `core.fileMode` off
 * does not read a file's executable bit from disk. Git knows a link or an executable file there
 * only where its index says so. A source without that limit can hold one on disk that its index
 * does not name: a new link nobody staged, a file made executable, a file replaced by a link.
 * The target could not read it back. The handoff ended with "did not match the handoff snapshot
 * after apply", after a whole apply and its undo, or, for an edit Git is told not to look at,
 * left the target with a plain file where the source has a link.
 *
 * Such a file is refused before the first write, by name. What the index does name is carried:
 * a staged link arrives as the file that stands for it, a staged executable as one.
 */

interface KindOnDisk {
  readonly path: string
  /** The mode the file has on disk in the source, as a tree names it. */
  readonly mode: string
  /** Git is told not to look at the file, so staging it means taking that mark off first. */
  readonly hidden: boolean
}

/** A file whose kind on disk the source's index does not name, for a target that needs it to. */
interface Unreadable extends KindOnDisk {
  readonly setting: 'core.symlinks' | 'core.fileMode'
  /** Whether it is the disk that has the link or the executable bit, or the index. */
  readonly onDisk: boolean
}

function sentence(file: Unreadable, target: string) {
  const what = file.setting === 'core.symlinks' ? 'a symbolic link' : 'executable'
  const where = file.onDisk
    ? `File ${file.path} is ${what} on disk in the source Workspace, and Git's index there does not say so.`
    : `File ${file.path} is ${what} in Git's index in the source Workspace, and on disk it is not.`
  const why =
    file.setting === 'core.symlinks'
      ? `${target} makes no symbolic links (core.symlinks is off there), so Git reads a link there only where its index names one.`
      : `${target} does not read a file's executable bit from disk (core.fileMode is off there), so Git knows a file as executable there only where its index says so.`
  const stage = file.hidden
    ? 'Take the mark that keeps Git from looking at the file off in the source and stage the file'
    : 'Stage the file in the source with "git add"'
  return `${where} ${capitalised(why)} ${stage}, or turn ${file.setting} on in the target, then hand off again.`
}

function capitalised(text: string) {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

/** The first of `files` whose link or executable bit, as `setting` asks, the index does not name. */
function firstUnreadable(
  files: readonly KindOnDisk[],
  indexed: ReadonlyMap<string, { readonly mode: string }>,
  setting: Unreadable['setting'],
) {
  const wanted = setting === 'core.symlinks' ? SYMLINK_MODE : EXECUTABLE_MODE
  const file = files.find((candidate) => {
    // A link has no executable bit to read: the target reads the link itself, from disk.
    if (setting === 'core.fileMode' && candidate.mode === SYMLINK_MODE) return false
    return (candidate.mode === wanted) !== (indexed.get(candidate.path)?.mode === wanted)
  })
  if (file === undefined) return null
  const unreadable: Unreadable = { ...file, setting, onDisk: file.mode === wanted }
  return unreadable
}

/**
 * Refuses, before the apply writes anything, a file the target could not read back as the source
 * has it: a link or an executable bit that is on disk in the source and not in its index, or the
 * other way round, for a target that takes links or modes from its index alone. `hidden` are the
 * edits Git is told not to look at that the handoff brings.
 */
export async function assertKindsFitTarget(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
  readonly hidden: readonly { readonly path: string; readonly mode: string }[]
}) {
  const { projectPath, workingPath, snapshotRef } = input
  const [links, modes] = await Promise.all([makesLinks(workingPath), readsModes(workingPath)])
  if (links && modes) return
  // The snapshot's first parent holds the source's index, and the snapshot its files.
  const [changes, indexed] = await Promise.all([
    treeChanges(projectPath, `${snapshotRef}^`, snapshotRef),
    filesAndLinksOf(projectPath, `${snapshotRef}^`),
  ])
  const files: KindOnDisk[] = [
    // A file that is gone from disk is no kind at all, and Git reads that anywhere.
    ...changes
      .filter((change) => change.status !== 'D')
      .map((change) => ({ path: change.path, mode: change.newMode, hidden: false })),
    ...input.hidden.map((edit) => ({ ...edit, hidden: true })),
  ]
  const unreadable =
    (links ? null : firstUnreadable(files, indexed, 'core.symlinks')) ??
    (modes ? null : firstUnreadable(files, indexed, 'core.fileMode'))
  if (unreadable) {
    throw new Error(sentence(unreadable, await namedWorkspace('target', workingPath)))
  }
}

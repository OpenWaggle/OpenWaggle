import { diskEntries, isMode, objectAs } from './workspace-handoff-disk-entries'
import { type IndexFlags, readIndexFlags } from './workspace-handoff-index-flags'
import { filesAndLinksOf, indexEntries, PLAIN_MODE } from './workspace-handoff-tree-files'

/*
 * The files of a checkout that Git is told not to look at (assume-unchanged, skip-worktree) and
 * that hold something else than Git stores for them. `git status` shows none of them, so a
 * handoff finds them itself: by reading each flagged path on disk. Nothing is written here.
 */

/** A flagged file that is not what a checkout writes, under the mode it has on disk. */
export interface EditedFlaggedFile {
  readonly path: string
  readonly mode: string
}

interface StoredFile {
  readonly mode: string
  readonly object: string
}

/** The ones of `names` that are on disk and are not what Git stores for them in `stored`. */
async function editedAmong(
  workingPath: string,
  names: readonly string[],
  stored: ReadonlyMap<string, StoredFile>,
  /** Any object of the repository. */
  like: string,
) {
  if (names.length === 0) return []
  const onDisk = await diskEntries(workingPath, names, like)
  return names.flatMap((name, index) => {
    const entry = stored.get(name)
    const found = onDisk[index]
    if (entry === undefined || found === null || found === undefined || found === 'other') return []
    const sameKind = isMode(found, entry.mode)
    if (sameKind && objectAs(found, entry.mode) === entry.object) return []
    // Other bytes under the mode Git stores, which is the one Git reads where it does not take
    // modes or links from disk. Otherwise the kind the disk shows.
    const mode = sameKind ? entry.mode : (found.mode ?? PLAIN_MODE)
    const edited: EditedFlaggedFile = { path: name, mode }
    return [edited]
  })
}

function flagged(flags: IndexFlags) {
  return [...new Set([...flags.assumeUnchanged, ...flags.skipWorktree])]
}

/**
 * The flagged files that are on disk and are not what a checkout of `tree` writes: other bytes,
 * another mode, a symbolic link where a file was or the other way round. `patched` are files a
 * handoff's patch writes already, which are left out. A file that is not on disk, as a sparse
 * checkout leaves it, is none. Nor is a path that holds a folder now, or whose folder is a file:
 * what a person put there is new to Git, so it is in the snapshot's trees like every new file.
 */
export async function editedFlaggedFiles(input: {
  readonly workingPath: string
  /** What the checkout's index holds: a tree, or a commit when the index is at it. */
  readonly tree: string
  readonly flags: IndexFlags
  readonly patched?: ReadonlySet<string>
}) {
  const { workingPath } = input
  const names = flagged(input.flags).filter((name) => !input.patched?.has(name))
  if (names.length === 0) return []
  return editedAmong(workingPath, names, await filesAndLinksOf(workingPath, input.tree), input.tree)
}

/**
 * The same against the checkout's index itself, for a checkout no tree of its index is at hand
 * for: one whose index need not be at its commit, as a staged change leaves it.
 */
export async function editedFlaggedFilesOfIndex(workingPath: string) {
  const names = flagged(await readIndexFlags(workingPath))
  if (names.length === 0) return []
  const stored = await indexEntries(workingPath)
  const like = stored.get(names[0] ?? '')?.object ?? ''
  return editedAmong(workingPath, names, stored, like)
}

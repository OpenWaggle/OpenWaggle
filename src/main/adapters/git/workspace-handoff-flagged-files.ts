import { diskEntries, isMode } from './workspace-handoff-disk-entries'
import type { IndexFlags } from './workspace-handoff-index-flags'
import { filesAndLinksOf, PLAIN_MODE } from './workspace-handoff-tree-files'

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
  const names = [...new Set([...input.flags.assumeUnchanged, ...input.flags.skipWorktree])].filter(
    (name) => !input.patched?.has(name),
  )
  if (names.length === 0) return []
  const [stored, onDisk] = await Promise.all([
    filesAndLinksOf(workingPath, input.tree),
    diskEntries(workingPath, names, input.tree),
  ])
  return names.flatMap((name, index) => {
    const entry = stored.get(name)
    const found = onDisk[index]
    if (entry === undefined || found === null || found === undefined || found === 'other') return []
    const sameKind = isMode(found, entry.mode)
    if (sameKind && found.stored === entry.object) return []
    // Other bytes under the mode Git stores, which is the one Git reads where it does not take
    // modes or links from disk. Otherwise the kind the disk shows.
    const mode = sameKind ? entry.mode : (found.mode ?? PLAIN_MODE)
    const edited: EditedFlaggedFile = { path: name, mode }
    return [edited]
  })
}

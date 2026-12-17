import * as Option from 'effect/Option'
import { platformPath } from '../../platform/platform-services'
import type { TreeChange } from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/** The file a path names on the checkout's disk, or null when it names none. */
async function fileIdentity(workingPath: string, relativePath: string) {
  const stats = await withFileSystem((fs) =>
    fs.lstat(platformPath().join(workingPath, relativePath)),
  ).catch(() => null)
  if (stats === null) return null
  return `${String(stats.dev)}:${Option.match(stats.ino, { onNone: () => '', onSome: String })}`
}

/**
 * The deletions of a patch that have to be made before the rest of it: each removes a file that
 * the patch adds again under a name the disk does not tell apart from the old one. On a disk that
 * ignores case, a rename from `old.txt` to `OLD.txt` is such a pair, and `git apply` refuses it
 * whole with "OLD.txt: already exists in working directory".
 *
 * The disk decides which names are one file: an added path that already names a file there is
 * paired with the deleted path that names the same file.
 */
export async function deletionsToMakeFirst(workingPath: string, changes: readonly TreeChange[]) {
  const deletions = changes.filter((change) => change.status === 'D')
  const additions = changes.filter((change) => change.status === 'A')
  if (deletions.length === 0 || additions.length === 0) return []
  const identities = (of: readonly TreeChange[]) =>
    Promise.all(of.map((change) => fileIdentity(workingPath, change.path)))
  const present = new Set((await identities(additions)).filter((identity) => identity !== null))
  if (present.size === 0) return []
  const deleted = await identities(deletions)
  return deletions.filter((_change, index) => {
    const identity = deleted[index] ?? null
    return identity !== null && present.has(identity)
  })
}

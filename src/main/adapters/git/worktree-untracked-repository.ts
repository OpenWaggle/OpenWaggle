import { failureCode, isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { readableName } from './unreadable-name'

/**
 * The first untracked (non-ignored) folder of a checkout that holds a `.git` entry (a folder or
 * file), as its path from the checkout; null when there is none.
 *
 * `git add -A` in a copied index records an untracked nested Git repository as a `160000` gitlink
 * holding only a commit hash whose objects live inside that nested repository. Force-removing the
 * outer worktree would permanently delete the nested repository's commits and edits even after a
 * snapshot, so `snapshotRemovalBlocker` keeps the worktree when one is present (ADR 0060, ADR 0100).
 */
export async function untrackedRepository(folder: string) {
  const untracked: string[] = []
  const entries = nulSeparatedEntries((entry) => {
    if (entry.endsWith('/')) untracked.push(entry.slice(0, -1))
  })
  const listed = await streamGit(
    folder,
    ['ls-files', '-z', '--others', '--exclude-standard', '--directory'],
    (chunk) => entries.push(chunk),
    { env: { GIT_CEILING_DIRECTORIES: platformPath().dirname(folder) } },
  )
  entries.end()
  if (listed.code !== 0) throw new Error(`Listing the untracked folders failed: ${listed.stderr}`)
  for (const name of untracked) readableName(name, 'Untracked folder')
  const held = await Promise.all(
    untracked.map((name) =>
      withFileSystem((fs) =>
        fs.lstat(platformPath().join(folder, ...name.split('/'), '.git')),
      ).then(
        () => true,
        (error: unknown) => {
          if (isNotFound(error) || failureCode(error) === 'ENOTDIR') return false
          throw error
        },
      ),
    ),
  )
  return untracked.find((_name, index) => held[index]) ?? null
}

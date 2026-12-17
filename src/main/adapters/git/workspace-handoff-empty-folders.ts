import { platformPath, platformPathFor } from '../../platform/platform-services'
import { checkoutTop } from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * Git does not know a folder that holds nothing. A patch that writes a file into one and is then
 * taken back removes the folder with the file, as it removes a folder it made. So the empty
 * folders a patch is about to write into are noted before the apply, and made again after an undo
 * that removed them.
 */

/** `a/b/c.txt` gives `a/b/c.txt`, `a/b` and `a`: the path and every folder on the way to it. */
function pathAndItsFolders(relativePath: string) {
  const names = [relativePath]
  for (let folder = platformPathFor('posix').dirname(relativePath); folder !== '.';) {
    names.push(folder)
    folder = platformPathFor('posix').dirname(folder)
  }
  return names
}

/** The folders at or above `paths` that are in the checkout and hold nothing, from its top. */
export async function emptyFoldersOnPaths(workingPath: string, paths: readonly string[]) {
  const candidates = [...new Set(paths.flatMap(pathAndItsFolders))]
  if (candidates.length === 0) return []
  const top = await checkoutTop(workingPath)
  const entries = await Promise.all(
    // A path that is no folder, or is not there, cannot be read as one.
    candidates.map((candidate) =>
      withFileSystem((fs) => fs.readDirectory(platformPath().join(top, candidate))).catch(
        () => null,
      ),
    ),
  )
  return candidates.filter((_candidate, index) => entries[index]?.length === 0)
}

/** Makes again the ones of `folders` that are gone. One with something at its path is left. */
export async function recreateFolders(workingPath: string, folders: readonly string[]) {
  if (folders.length === 0) return
  const top = await checkoutTop(workingPath)
  await Promise.all(
    folders.map((folder) =>
      withFileSystem((fs) =>
        fs.makeDirectory(platformPath().join(top, folder), { recursive: true }),
      ).catch(() => undefined),
    ),
  )
}

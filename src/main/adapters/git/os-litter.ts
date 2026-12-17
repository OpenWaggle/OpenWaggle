import type { DirectoryEntry } from 'effect/FileSystem'

/**
 * Files an operating system writes into a folder a person opens: Finder's view settings on macOS
 * and the thumbnail cache of Windows Explorer. They hold no one's work, and Git deletes a folder
 * holding only them with a worktree that has no submodule.
 */
const OS_LITTER: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db'])

/** Whether a folder entry is such a file, and not a folder or a link by that name. */
export function isOsLitter(entry: DirectoryEntry) {
  return entry.type === 'File' && OS_LITTER.has(entry.name)
}

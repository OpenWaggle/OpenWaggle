import { realPathOf } from '../../adapters/git/platform-files'
import { platformPath } from '../../platform/platform-services'
import {
  SESSION_FOLDER_MISSING_MESSAGE,
  SESSION_WORKTREE_FOLDER_MISSING_MESSAGE,
} from '@shared/domain/session-worktree-messages'
import { managedWorktreeRoots } from './session-worktree-path'
import { withFileSystem } from '../../platform/platform-file-errors'

/** A file error that says a path does not exist. */
export function isMissingPathError(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return error.code === 'ENOENT' || error.code === 'ENOTDIR'
}

function isInside(root: string, folder: string) {
  const relative = platformPath().relative(root, folder)
  return relative !== '' && !relative.startsWith('..') && !platformPath().isAbsolute(relative)
}

/**
 * The Host's sentence for a Session folder that no longer exists, such as a worktree deleted
 * outside OpenWaggle, or null while it exists or cannot be inspected. A read in that folder can
 * never succeed until the Session is recreated or switched, so its caller names the failure
 * (`folder-missing`) instead of passing on the file error.
 */
export async function missingSessionFolderSentence(folder: string) {
  try {
    await withFileSystem((fs) => fs.stat(folder))
    return null
  } catch (error) {
    if (!isMissingPathError(error)) return null
  }
  const baseRoots = managedWorktreeRoots()
  // The stored path may be the resolved one (`/private/tmp/…` on macOS).
  const realRoots = await Promise.all(baseRoots.map((root) => realPathOf(root).catch(() => root)))
  const roots = [...baseRoots, ...realRoots]
  const resolved = platformPath().resolve(folder)
  return roots.some((candidate) => isInside(candidate, resolved))
    ? SESSION_WORKTREE_FOLDER_MISSING_MESSAGE
    : SESSION_FOLDER_MISSING_MESSAGE
}

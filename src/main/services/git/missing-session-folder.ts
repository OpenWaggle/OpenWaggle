import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  SESSION_FOLDER_MISSING_MESSAGE,
  SESSION_WORKTREE_FOLDER_MISSING_MESSAGE,
} from '@shared/domain/session-worktree-messages'
import { managedWorktreeRoot } from './session-worktree-path'

/** A file error that says a path does not exist. */
export function isMissingPathError(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return error.code === 'ENOENT' || error.code === 'ENOTDIR'
}

function isInside(root: string, folder: string) {
  const relative = path.relative(root, folder)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The Host's sentence for a Session folder that no longer exists, such as a worktree deleted
 * outside OpenWaggle, or null while it exists or cannot be inspected. A read in that folder can
 * never succeed until the Session is recreated or switched, so its caller names the failure
 * (`folder-missing`) instead of passing on the file error.
 */
export async function missingSessionFolderSentence(folder: string) {
  try {
    await stat(folder)
    return null
  } catch (error) {
    if (!isMissingPathError(error)) return null
  }
  const root = managedWorktreeRoot()
  // The stored path may be the resolved one (`/private/tmp/…` on macOS).
  const roots = [root, await realpath(root).catch(() => root)]
  const resolved = path.resolve(folder)
  return roots.some((candidate) => isInside(candidate, resolved))
    ? SESSION_WORKTREE_FOLDER_MISSING_MESSAGE
    : SESSION_FOLDER_MISSING_MESSAGE
}

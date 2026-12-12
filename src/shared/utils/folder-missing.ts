import { SESSION_FOLDER_MISSING_CODE } from '../domain/session-worktree-messages'
import type { FolderMissingAnswer } from '../types/folder-missing'

/** Whether a read answered that the Session folder it reads no longer exists. */
export function isFolderMissingAnswer(value: unknown): value is FolderMissingAnswer {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === SESSION_FOLDER_MISSING_CODE &&
    'message' in value &&
    typeof value.message === 'string'
  )
}

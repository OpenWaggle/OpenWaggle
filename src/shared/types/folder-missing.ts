import type { SESSION_FOLDER_MISSING_CODE } from '../domain/session-worktree-messages'

/**
 * A read in a Session folder that no longer exists, such as a worktree removed outside
 * OpenWaggle, with the Host's sentence. An answer rather than a refusal: a window polls these
 * reads, and the desktop app logs every refused call.
 */
export interface FolderMissingAnswer {
  readonly type: typeof SESSION_FOLDER_MISSING_CODE
  readonly message: string
}

/** Why a worktree Session whose worktree is gone cannot run or be copied until it is recreated. */
export const SESSION_WORKTREE_MISSING_MESSAGE =
  "This session's worktree no longer exists. Recreate it, or switch this session to the current checkout."

/**
 * What the Session Host says when a Session's managed worktree folder was deleted outside
 * OpenWaggle, so its Git status and Workspace setup cannot be read (code `folder-missing`).
 */
export const SESSION_WORKTREE_FOLDER_MISSING_MESSAGE =
  "This Session's worktree folder no longer exists."

/** The same, for a Session folder that is not a managed worktree. */
export const SESSION_FOLDER_MISSING_MESSAGE = "This Session's folder no longer exists."

/** The code of a read refused because the Session's folder no longer exists. */
export const SESSION_FOLDER_MISSING_CODE = 'folder-missing'

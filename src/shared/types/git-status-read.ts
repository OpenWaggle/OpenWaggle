import type { GitStatusSummary } from './git'

/**
 * A Status read of a folder Git cannot read: not a repository, or a Session folder that no longer
 * exists (`SESSION_FOLDER_MISSING_CODE`), such as a worktree removed outside OpenWaggle. An
 * answer rather than a refusal, since polling it would log one refusal a read. A failed read of
 * a real tree still rejects, so it is never mistaken for a clean one.
 */
export interface GitStatusUnavailable {
  readonly unavailable: 'not-git-repo' | 'folder-missing'
  readonly message: string
}

export type GitStatusRead = GitStatusSummary | GitStatusUnavailable

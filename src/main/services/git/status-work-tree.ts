import type { GitStatusUnavailable } from '@shared/types/git-status-read'
import type { GitExecResult } from '../../adapters/git/run-git'
import { missingSessionFolderSentence } from './missing-session-folder'

export const NOT_A_REPOSITORY_MESSAGE = 'Selected folder is not a Git repository.'

/**
 * Whether Git reads the folder as inside a work tree, from the first line of
 * `rev-parse --is-inside-work-tree --abbrev-ref HEAD`, and what the rest says of the branch. Git
 * prints the first answer before it reads HEAD, so the line is what `isGitRepository`'s own
 * `rev-parse --is-inside-work-tree` prints: `true` exactly when that one exits 0 with `true`,
 * whatever HEAD does after it (a repository with no commit yet fails there with 128). A folder
 * Git cannot set up (missing, outside any repository, refused by safe.directory) prints nothing
 * and a bare repository prints `false`. One child where a refresh ran two.
 */
export function workTreeAndBranch(result: GitExecResult) {
  const lineEnd = result.stdout.indexOf('\n')
  const first = lineEnd === -1 ? result.stdout : result.stdout.slice(0, lineEnd)
  const ran = result.executionFailed !== true && result.timedOut !== true && result.aborted !== true
  const branchResult: GitExecResult = {
    ...result,
    stdout: lineEnd === -1 ? '' : result.stdout.slice(lineEnd + 1),
  }
  return { insideWorkTree: ran && first.trim() === 'true', branchResult }
}

/** What Status answers for a folder that is no work tree: missing, or no repository. */
export async function statusUnavailable(projectPath: string) {
  const missing = await missingSessionFolderSentence(projectPath)
  const answer: GitStatusUnavailable =
    missing === null
      ? { unavailable: 'not-git-repo', message: NOT_A_REPOSITORY_MESSAGE }
      : { unavailable: 'folder-missing', message: missing }
  return answer
}

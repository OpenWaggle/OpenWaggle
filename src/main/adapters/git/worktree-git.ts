import { runGit } from './run-git'

export interface WorktreeCreateOptions {
  readonly signal?: AbortSignal
  /**
   * The new checkout gets the bytes of a file kept with Git LFS from the repository's own `lfs`
   * folder and from nowhere else: a file whose bytes are not there is written as its pointer. A
   * Workspace handoff asks for this, so its target holds what the source holds.
   */
  readonly withoutLfsDownloads?: boolean
}

export function runWorktreeGit(projectPath: string, args: string[], signal?: AbortSignal) {
  return signal ? runGit(projectPath, args, { signal }) : runGit(projectPath, args)
}

export function throwIfGitAborted(signal?: AbortSignal, result?: { readonly aborted?: boolean }) {
  signal?.throwIfAborted()
  if (!result?.aborted) return
  const error = new Error('Git operation was aborted.')
  error.name = 'AbortError'
  throw error
}

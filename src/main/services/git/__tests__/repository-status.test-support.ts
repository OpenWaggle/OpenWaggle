import type { GitStatusRead } from '@shared/types/git-status-read'

/** The Status of a tree the test made a repository; an unavailable answer fails the test. */
export function repositoryStatus(read: GitStatusRead) {
  if ('unavailable' in read) throw new Error(`Status was unavailable: ${read.message}`)
  return read
}

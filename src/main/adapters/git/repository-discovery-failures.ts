/*
 * What Git writes, in the C locale, when it reaches no repository through the folder it runs in.
 * Some of it changed between Git 2.53.0 and Git 2.56.1, the versions compared here (`setup.c`).
 */

/** Git found no repository in the folder or any folder above it (to a mount point). */
export const NOT_A_REPOSITORY =
  /not a git repository \(or any (?:of the parent directories|parent up to)/u

/**
 * A `.git` file that names a git directory that is not there, such as a removed worktree's. Git
 * 2.53 says `not a git repository: <git dir>`; Git 2.56 says `gitfile does not point to a valid
 * repository: <.git file>`.
 */
export const MISSING_GIT_DIRECTORY =
  /fatal: (?:not a git repository|gitfile does not point to a valid repository): /u

/**
 * A `.git` that is neither a file nor a folder (a FIFO, a socket), or that Git cannot look at for
 * a reason other than its absence (a symbolic link loop). Git 2.53 passed over it to the folders
 * above, so with no repository there it said `NOT_A_REPOSITORY`; Git 2.56 stops at it with
 * `not a regular file: '<.git>'` or `error reading '<.git>'`. Only `.git`'s own path ends either.
 */
const UNUSABLE_GIT_ENTRY = /^fatal: (?:not a regular file:|error reading) '.*[/\\]\.git'$/mu

/** `not a git repository` in any form, as the commit, branch and checkpoint ref reads took it. */
const ANY_NOT_A_REPOSITORY = /not a git repository/iu

/**
 * Whether Git's `stderr` says it reached no repository through the folder: none there or above
 * it, a `.git` file naming a git directory that is gone, or a `.git` that is no file or folder,
 * as Git 2.53 and Git 2.56 each say it. A `.git` file Git cannot read as one (`invalid gitfile
 * format`, `no path in gitfile`) is not counted: both versions say that the same way, and neither
 * ever called it no repository.
 */
export function reachesNoRepository(stderr: string) {
  return (
    ANY_NOT_A_REPOSITORY.test(stderr) ||
    MISSING_GIT_DIRECTORY.test(stderr) ||
    UNUSABLE_GIT_ENTRY.test(stderr)
  )
}

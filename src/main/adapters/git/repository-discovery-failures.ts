/*
 * What Git's repository discovery writes, in the C locale, when it reaches no repository through
 * the folder it runs in. Some of it changed between Git 2.53.0 and Git 2.56.1, the versions
 * compared here (`setup.c`). Every pattern reads a whole message from the start of a line, where
 * Git writes it, so a path that holds the same words, or a hook's line that quotes Git, is not
 * taken for it. Only discovery's own messages count: `git http-fetch` and `git diff` say `not a
 * git repository` in other words, and no caller here runs them.
 */

/** Git found no repository in the folder or any folder above it (to a mount point). */
export const NOT_A_REPOSITORY =
  /^fatal: not a git repository \(or any (?:of the parent directories|parent up to mount point )/mu

/**
 * A `.git` file that names a git directory that is not a repository, such as a removed
 * worktree's: Git 2.53 says `not a git repository: <git dir>`, Git 2.56 `gitfile does not point
 * to a valid repository: <.git file>`. Also `not a git repository: '<GIT_DIR>'`, when `GIT_DIR`
 * names one, in both versions.
 */
export const MISSING_GIT_DIRECTORY =
  /^fatal: (?:not a git repository|gitfile does not point to a valid repository): /mu

/**
 * A `.git` that is neither a file nor a folder (a FIFO, a socket), or that Git cannot look at for
 * a reason other than its absence (a symbolic link loop). Git 2.53 passed over it to the folders
 * above, so with no repository there it said `NOT_A_REPOSITORY`; Git 2.56 stops at it with
 * `not a regular file: '<.git>'` or `error reading '<.git>'`. Only `.git`'s own path ends either.
 */
const UNUSABLE_GIT_ENTRY = /^fatal: (?:not a regular file:|error reading) '.*[/\\]\.git'$/mu

/**
 * Whether Git's output says it reached no repository through the folder: none there or above it,
 * a `.git` file naming a git directory that is gone, or a `.git` that is no file or folder, as Git
 * 2.53 and Git 2.56 each say it. A `.git` file Git cannot read as one (`invalid gitfile format`,
 * `no path in gitfile`) is not counted: both versions say that the same way, and neither ever
 * called it no repository. `output` may join stdout to stderr; any line may match.
 */
export function reachesNoRepository(output: string) {
  return (
    NOT_A_REPOSITORY.test(output) ||
    MISSING_GIT_DIRECTORY.test(output) ||
    UNUSABLE_GIT_ENTRY.test(output)
  )
}

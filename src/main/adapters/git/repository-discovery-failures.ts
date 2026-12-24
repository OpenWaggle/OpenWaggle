/*
 * What Git's repository discovery writes, in the C locale, when it reaches no repository through
 * the folder it runs in. Some of it changed between Git 2.53.0 and Git 2.56.1, the versions
 * compared here (`setup.c`). Every pattern reads a whole message from the start of a line, where
 * Git writes it, so a path that holds the same words, or a line that quotes Git in mid-line, is
 * not taken for it. A hook that relays Git's `fatal:` line at the start of a line is. Only
 * discovery's own messages count: `git http-fetch` and `git diff` say `not a git repository` in
 * other words, and no caller here runs them.
 *
 * Only Git's untranslated `fatal: ` prefix is read, as Git writes it in the C locale or where its
 * catalog leaves the prefix untranslated. The turn checkpoint ref listing
 * (`turn-checkpoint-refs.ts`) and `repository-identity.ts` run Git with `LC_ALL=C`. The commit and
 * branch callers keep the person's locale, by choice: their Git runs the person's own hooks
 * (pre-commit, commit-msg, post-checkout), and a failure no pattern reads is shown in the Commit
 * dialog or a branch toast in Git's and the hooks' own words. The alternative,
 * `englishGitMessages()` in `services/git/repository-root.ts` (`LC_MESSAGES=C`), would make Git's
 * messages English, but the hooks inherit it too and their output would turn English as well. So
 * under a translated prefix (German `Schwerwiegend: `) those callers answer an unknown failure with
 * Git's message instead of "not a Git repository", as `mapCommitFailure` already does for its other
 * phrases, which it reads in English only. The bare substring read before missed those too wherever
 * the catalog also translates the message, as every Git 2.56.1 catalog that translates the prefix
 * does for `not a git repository`.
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
 * A `.git` that is neither a file nor a folder (a FIFO, a socket), or that Git cannot `stat` for
 * any reason but its absence: a symbolic link loop, or a symbolic link into a folder the person
 * may not enter (`EACCES`), among others. Git 2.53 passed over it to the folders above, so with no
 * repository there it said `NOT_A_REPOSITORY`; Git 2.56 stops at it with `not a regular file:
 * '<.git>'` or `error reading '<.git>'`. Only `.git`'s own path ends either. Counting it as no
 * repository keeps what Git 2.53 did, at a cost: a `.git` Git cannot look at for now (a folder
 * locked for a while) may still hold a repository, and the checkpoint ref deletion then leaves
 * that repository's refs in place (`turn-checkpoint-refs.ts`).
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

import { repositoryIdentityOf } from '@shared/utils/repository-identity'
import { isMissingPath, withFileSystem } from '../../platform/platform-file-errors'
import { realPathOf } from './platform-files'
import { MISSING_GIT_DIRECTORY, NOT_A_REPOSITORY } from './repository-discovery-failures'
import { type GitExecResult, gitFailureReason, runGit } from './run-git'

/** Local plumbing only; a wedged Git must not hold up a project list. */
const GIT_TIMEOUT_MS = 10_000
const GIT_OPTIONS = { timeoutMs: GIT_TIMEOUT_MS }
/** Git's messages in English whatever the person's language, so the refusals below read. */
const ENGLISH_GIT_OPTIONS = { ...GIT_OPTIONS, env: { LC_ALL: 'C' } }
/** `safe.directory`: Git refuses a repository another user owns. */
const DUBIOUS_OWNERSHIP = /detected dubious ownership/u
/** The newline Git ends its answer with; a folder name may end in spaces, so nothing else goes. */
const FINAL_NEWLINE = /\r?\n$/u
const COMMON_DIRECTORY = ['rev-parse', '--path-format=absolute', '--git-common-dir']
/** The remote a repository is known by: the name `git clone` gives it. */
const CLONED_REMOTE = 'origin'
/**
 * The first URL `origin` fetches from, with `insteadOf` applied as `git fetch` applies it, and
 * neither `pushurl` nor `pushInsteadOf`. It prints that one URL as it is, newline included, so no
 * other remote's URL can write a line that reads as `origin`'s.
 */
const ORIGIN_URL = ['remote', 'get-url', CLONED_REMOTE]
/** `git remote get-url` exits 2 when the repository has no such remote, and only then. */
const NO_SUCH_REMOTE_CODE = 2
const NO_SUCH_REMOTE = /No such remote/u
/** The one newline Git ends the URL with; a newline or carriage return before it is the URL's. */
const URL_END = /\n$/u

/** Git that did not run says nothing about the folder, so the read fails instead of guessing. */
function assertRan(result: GitExecResult) {
  if (result.executionFailed === true || result.timedOut === true || result.aborted === true) {
    throw new Error(`Git could not read the repository identity: ${gitFailureReason(result)}`)
  }
}

/**
 * Why Git could not read the repository that holds a folder it did not call a non-repository:
 * the folder may still be in one, so the read fails instead of saying it is not.
 */
function refusal(result: GitExecResult) {
  if (DUBIOUS_OWNERSHIP.test(result.stderr)) {
    return 'Git refuses the repository because another user owns it (safe.directory).'
  }
  if (MISSING_GIT_DIRECTORY.test(result.stderr)) {
    return "The folder's .git file names a Git directory that is not there."
  }
  return `Git could not read the repository: ${gitFailureReason(result)}.`
}

/** The real path of a folder, or null when no folder is there. */
async function existingFolder(folder: string) {
  try {
    const real = await realPathOf(folder)
    const info = await withFileSystem((fs) => fs.stat(real))
    return info.type === 'Directory' ? real : null
  } catch (error) {
    if (isMissingPath(error)) return null
    throw error
  }
}

/** `origin`'s URL (`ORIGIN_URL`), or null when the repository has no `origin`. */
async function originUrl(commonDirectory: string) {
  const args = ['--git-dir', commonDirectory, ...ORIGIN_URL]
  const read = await runGit(commonDirectory, args, ENGLISH_GIT_OPTIONS)
  assertRan(read)
  if (read.code === NO_SUCH_REMOTE_CODE && NO_SUCH_REMOTE.test(read.stderr)) return null
  if (read.code !== 0) {
    throw new Error(`Git could not read the origin remote: ${gitFailureReason(read)}`)
  }
  return read.stdout.replace(URL_END, '')
}

/**
 * The Repository identity of the Git repository `folder` belongs to (`repositoryIdentityOf`), or
 * null when the folder is missing or Git finds no repository in it or above it. A folder inside a
 * submodule belongs to the submodule's own repository.
 *
 * `origin` is read through the common git directory, as the main checkout sees it, so a linked
 * worktree has its main checkout's identity even with `extensions.worktreeConfig` giving it
 * remotes of its own. Git gives its first fetch URL with `insteadOf` applied (`ORIGIN_URL`).
 *
 * Rejects, with the reason, when Git cannot run, when it refuses the repository (another user owns
 * it, `safe.directory`), when the folder's `.git` file names a git directory that is gone, on any
 * other `rev-parse` failure, and when it cannot read `origin`: none of these says the folder is
 * outside a repository. From Git 2.56 that includes, on purpose, a `.git` that is neither a file
 * nor a folder or that Git cannot look at: Git stops there (`not a regular file: '<.git>'`,
 * `error reading '<.git>'`, which `reachesNoRepository` counts as no repository for the
 * checkpoint, commit and branch callers), and the read fails closed rather than give a folder
 * another repository's identity, or none. Git 2.53 and earlier walk past such a `.git` themselves
 * and never say so, so there the read answers `null` or the identity of a repository above the
 * folder, as Git found it.
 */
export async function readRepositoryIdentity(folder: string) {
  const real = await existingFolder(folder)
  if (real === null) return null
  const common = await runGit(real, COMMON_DIRECTORY, ENGLISH_GIT_OPTIONS)
  assertRan(common)
  if (common.code !== 0) {
    if (NOT_A_REPOSITORY.test(common.stderr)) return null
    throw new Error(refusal(common))
  }
  const commonDirectory = await realPathOf(common.stdout.replace(FINAL_NEWLINE, ''))
  const url = await originUrl(commonDirectory)
  const remotes = url === null ? [] : [{ name: CLONED_REMOTE, url }]
  return repositoryIdentityOf(remotes, commonDirectory)
}

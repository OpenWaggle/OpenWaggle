import { type GitRemote, repositoryIdentityOf } from '@shared/utils/repository-identity'
import { isMissingPath, withFileSystem } from '../../platform/platform-file-errors'
import { realPathOf } from './platform-files'
import { type GitExecResult, gitFailureReason, runGit } from './run-git'

/** Local plumbing only; a wedged Git must not hold up a project list. */
const GIT_TIMEOUT_MS = 10_000
const GIT_OPTIONS = { timeoutMs: GIT_TIMEOUT_MS }
/** Git's messages in English whatever the person's language, so the refusals below read. */
const ENGLISH_GIT_OPTIONS = { ...GIT_OPTIONS, env: { LC_ALL: 'C' } }
/** Git found no repository in the folder or any folder above it (to a mount point). */
const NOT_A_REPOSITORY = /not a git repository \(or any (?:of the parent directories|parent up to)/u
/** `safe.directory`: Git refuses a repository another user owns. */
const DUBIOUS_OWNERSHIP = /detected dubious ownership/u
/** A `.git` file that names a git directory that is not there, such as a removed worktree's. */
const MISSING_GIT_DIRECTORY = /not a git repository: /u
/** The newline Git ends its answer with; a folder name may end in spaces, so nothing else goes. */
const FINAL_NEWLINE = /\r?\n$/u
const COMMON_DIRECTORY = ['rev-parse', '--path-format=absolute', '--git-common-dir']
/** A `git remote -v` line for the URL a remote fetches from (`insteadOf` applied). */
const FETCH_URL = /^([^\t]+)\t(.*) \(fetch\)$/u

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

function fetchRemotes(stdout: string) {
  return stdout.split(/\r?\n/u).flatMap((line) => {
    const [, name, url] = FETCH_URL.exec(line) ?? []
    const remote: GitRemote[] = name === undefined || url === undefined ? [] : [{ name, url }]
    return remote
  })
}

/**
 * The Repository identity of the Git repository `folder` belongs to (`repositoryIdentityOf`), or
 * null when the folder is missing or Git finds no repository in it or above it. A folder inside a
 * submodule belongs to the submodule's own repository.
 *
 * The remotes are read through the common git directory, as the main checkout sees them, so a
 * linked worktree has its main checkout's identity even with `extensions.worktreeConfig` giving
 * it remotes of its own.
 *
 * Rejects, with the reason, when Git cannot run, when it refuses the repository (another user
 * owns it, `safe.directory`), when the folder's `.git` file names a git directory that is gone,
 * on any other `rev-parse` failure, and when it cannot list the remotes: none of these says the
 * folder is outside a repository.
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
  const listed = await runGit(
    commonDirectory,
    ['--git-dir', commonDirectory, 'remote', '-v'],
    GIT_OPTIONS,
  )
  assertRan(listed)
  if (listed.code !== 0) {
    throw new Error(`Git could not list the remotes: ${gitFailureReason(listed)}`)
  }
  return repositoryIdentityOf(fetchRemotes(listed.stdout), commonDirectory)
}

import { type GitRemote, repositoryIdentityOf } from '@shared/utils/repository-identity'
import { isMissingPath, withFileSystem } from '../../platform/platform-file-errors'
import { realPathOf } from './platform-files'
import { type GitExecResult, gitFailureReason, runGit } from './run-git'

/** Local plumbing only; a wedged Git must not hold up a project list. */
const GIT_TIMEOUT_MS = 10_000
const GIT_OPTIONS = { timeoutMs: GIT_TIMEOUT_MS }
const COMMON_DIRECTORY = ['rev-parse', '--path-format=absolute', '--git-common-dir']
/** A `git remote -v` line for the URL a remote fetches from (`insteadOf` applied). */
const FETCH_URL = /^([^\t]+)\t(.*) \(fetch\)$/u

/** Git that did not run says nothing about the folder, so the read fails instead of guessing. */
function assertRan(result: GitExecResult) {
  if (result.executionFailed === true || result.timedOut === true || result.aborted === true) {
    throw new Error(`Git could not read the repository identity: ${gitFailureReason(result)}`)
  }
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
 * null when the folder is missing or not inside a Git repository. A folder inside a submodule
 * belongs to the submodule's own repository.
 *
 * The remotes are read through the common git directory, as the main checkout sees them, so a
 * linked worktree has its main checkout's identity even with `extensions.worktreeConfig` giving
 * it remotes of its own. A failure to run Git rejects, since it says nothing about the folder.
 */
export async function readRepositoryIdentity(folder: string) {
  const real = await existingFolder(folder)
  if (real === null) return null
  const common = await runGit(real, COMMON_DIRECTORY, GIT_OPTIONS)
  assertRan(common)
  if (common.code !== 0) return null
  const commonDirectory = await realPathOf(common.stdout.trim())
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

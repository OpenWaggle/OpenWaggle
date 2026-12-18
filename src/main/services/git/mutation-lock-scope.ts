import { pathExists, realPathOf } from '../../adapters/git/platform-files'
import { platformPath } from '../../platform/platform-services'
import { isGitHostDraining } from './git-mutation-bounds'
import { GitMutationLockBusyError, PASSING_FAILURES } from './mutation-lock-file'
import { failureOf, pause } from './mutation-lock-file-system'
import { unreadGitPointerRefusal } from './mutation-lock-refusal'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * Which lock the Git work of a checkout takes. Every checkout of a repository shares its common
 * Git directory, so that directory is the lock's key in this process, and for a mutation the
 * folder of the lock file between processes. A linked worktree names it in two files: its `.git`
 * file names the worktree's own Git directory, and `commondir` there names the common one.
 */

const POLL_MS = 50
/** The file is not there, which is an answer: the checkout is the repository's main one, or none. */
const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])

/** How long a mutation goes on trying to read; null for work that only this process orders. */
type ReadWait = { readonly waitLimitMs: number } | null

/** Why a file that cannot be read is not read again, or null while it still is. */
function noMoreTries(code: string, deadline: number) {
  if (!PASSING_FAILURES.has(code)) return 'at-once'
  if (isGitHostDraining()) return 'host-stopping'
  return Date.now() >= deadline ? 'at-limit' : null
}

/**
 * Reads one of the two files, and answers nothing for one that is not there. One that is there
 * and cannot be read (too many open files) was answered as nothing too: the key was then the
 * `.git` file itself or the worktree's own Git directory, and the mutation ran beside another
 * process's with no lock and nothing in the log. A mutation now reads it again for as long as it
 * may wait for the lock, and is then refused as it is for a lock another process keeps. It is
 * refused at once for a reason that does not pass, where Git cannot read the file either.
 */
async function readPointer(file: string, wait: ReadWait) {
  const deadline = Date.now() + (wait?.waitLimitMs ?? 0)
  while (true) {
    const read = await withFileSystem((fs) => fs.readFileString(file, 'utf8')).catch(failureOf)
    if (typeof read === 'string') return read
    // The network lock orders this process's own fetches and pushes: it takes the key it gets.
    if (NOT_THERE.has(read.code) || wait === null) return ''
    const stopped = noMoreTries(read.code, deadline)
    if (stopped !== null) {
      const { waitLimitMs } = wait
      throw new GitMutationLockBusyError(
        unreadGitPointerRefusal({ file, reason: read.reason, stopped, waitLimitMs }),
      )
    }
    await pause(POLL_MS)
  }
}

async function canonicalGitDirectory(gitEntry: string, wait: ReadWait) {
  const entryStats = await withFileSystem((fs) => fs.lstat(gitEntry)).catch(() => null)
  if (entryStats?.type === 'Directory') {
    return realPathOf(gitEntry).catch(() => platformPath().resolve(gitEntry))
  }
  if (entryStats?.type !== 'File') return platformPath().resolve(gitEntry)

  const pointer = await readPointer(gitEntry, wait)
  const gitDirValue = /^gitdir:\s*(.+)$/imu.exec(pointer)?.[1]?.trim()
  if (!gitDirValue) return platformPath().resolve(gitEntry)
  const gitDir = platformPath().resolve(platformPath().dirname(gitEntry), gitDirValue)
  const commonDirValue = (await readPointer(platformPath().join(gitDir, 'commondir'), wait)).trim()
  const commonDir = commonDirValue ? platformPath().resolve(gitDir, commonDirValue) : gitDir
  return realPathOf(commonDir).catch(() => commonDir)
}

/** Resolve path aliases and opened subdirectories to one checkout without merging linked worktrees. */
export async function resolveGitWorktreeScope(workingPath: string) {
  const resolvedWorkingPath = await realPathOf(workingPath).catch(() =>
    platformPath().resolve(workingPath),
  )
  let candidate = resolvedWorkingPath
  while (true) {
    const gitEntry = platformPath().join(candidate, '.git')
    if (await pathExists(gitEntry)) return candidate
    const parent = platformPath().dirname(candidate)
    if (parent === candidate) return resolvedWorkingPath
    candidate = parent
  }
}

/**
 * Resolve every linked worktree in one repository to its common Git directory, the lock's `key`.
 * A folder with no `.git` entry above it is no repository's: its key is the folder, and it has
 * no lock file to take.
 */
export async function resolveGitMutationScope(workingPath: string, wait: ReadWait) {
  const checkoutPath = await resolveGitWorktreeScope(workingPath)
  const gitEntry = platformPath().join(checkoutPath, '.git')
  const isRepository = await pathExists(gitEntry)
  return {
    key: isRepository ? await canonicalGitDirectory(gitEntry, wait) : checkoutPath,
    isRepository,
  }
}

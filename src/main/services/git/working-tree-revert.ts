import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import type { GitRevertAllCandidate, GitWorkingTreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { invalidateGitStatusCache } from '../git-status-cache'
import { withGitMutationLock } from './mutation-lock'
import { resolveRepositoryRoot } from './repository-root'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS } from './status-constants'
import { invalidateVcsStatus } from './vcs-status-cache'
import { revertAllGitChanges } from './working-tree-service'

/** Paths whose file details are read at once while fingerprinting the working tree. */
const STAT_BATCH_SIZE = 256

const CHANGED_SINCE_CONFIRMATION: GitWorkingTreeMutationResult = {
  ok: false,
  code: 'changed',
  message:
    'The working tree changed after you confirmed, so nothing was reverted. Review the changes and try again.',
}

async function fileDetails(root: string, gitPath: string) {
  const details = await lstat(path.join(root, gitPath)).catch(() => null)
  return details === null
    ? `${gitPath}\0missing`
    : `${gitPath}\0${String(details.mode)}\0${String(details.size)}\0${String(details.mtimeMs)}`
}

/**
 * HEAD, the index and the working tree as one value, so a revert confirmed against one state never
 * runs against another. Status alone misses a second edit to a file that was already modified, so
 * the size and modification time of every changed or untracked file count too. Null when Git cannot
 * read the tree; the revert then fails on its own.
 */
async function workingTreeFingerprint(root: string) {
  const [head, status, changed] = await Promise.all([
    runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    runGit(root, [
      ...GIT_LITERAL_PATHS,
      'status',
      '--porcelain=v2',
      '-z',
      '--untracked-files=all',
      '--ignored=no',
    ]),
    runGit(root, [
      ...GIT_LITERAL_PATHS,
      'ls-files',
      '-z',
      '--modified',
      '--others',
      '--exclude-standard',
    ]),
  ])
  if (status.code !== 0 || changed.code !== 0) return null
  const hash = createHash('sha256')
  hash.update(head.code === 0 ? head.stdout.trim() : 'no-head')
  hash.update('\0\0')
  hash.update(status.stdout)
  const paths = [...new Set(changed.stdout.split('\0').filter(Boolean))].sort()
  for (let start = 0; start < paths.length; start += STAT_BATCH_SIZE) {
    const batch = paths.slice(start, start + STAT_BATCH_SIZE)
    for (const details of await Promise.all(batch.map((entry) => fileDetails(root, entry)))) {
      hash.update('\0\0')
      hash.update(details)
    }
  }
  return hash.digest('hex')
}

async function revertRoot(projectPath: string) {
  return (await resolveRepositoryRoot(projectPath)) ?? projectPath
}

/** What a client shows before it asks to revert every change in `projectPath`'s repository. */
export async function readRevertAllCandidate(projectPath: string) {
  const repositoryRoot = await resolveRepositoryRoot(projectPath)
  const candidate: GitRevertAllCandidate = {
    fingerprint: await workingTreeFingerprint(repositoryRoot ?? projectPath),
    wholeRepository: repositoryRoot !== null && repositoryRoot !== projectPath,
  }
  return candidate
}

/**
 * Reverts every change after the person confirmed the candidate whose fingerprint was
 * `expectedFingerprint`, and only if the tree still has it. Runs to the end once started, even if
 * the client that asked goes away, so the mutation lock is never released under a running Git.
 */
export function revertAllConfirmed(projectPath: string, expectedFingerprint: string | null) {
  return withGitMutationLock(
    projectPath,
    Effect.promise(async () => {
      const current = await workingTreeFingerprint(await revertRoot(projectPath))
      if (current !== expectedFingerprint) return CHANGED_SINCE_CONFIRMATION
      const result = await revertAllGitChanges(projectPath)
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      return result
    }),
  ).pipe(Effect.uninterruptible)
}

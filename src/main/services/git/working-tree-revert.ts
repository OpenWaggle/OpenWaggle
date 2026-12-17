import { platformPath } from '../../platform/platform-services'
import { sha256Hasher } from '../../adapters/platform/hashing'
import type { GitRevertAllCandidate, GitWorkingTreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { nulSeparatedEntries, streamGitOutput } from '../../adapters/git/stream-git'
import { invalidateGitStatusCache } from '../git-status-cache'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from './git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from './mutation-lock'
import { resolveRepositoryRoot, untrackedFilesHidden } from './repository-root'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS } from './status-constants'
import { invalidateVcsStatus } from './vcs-status-cache'
import { revertAllGitChanges } from './working-tree-service'
import { linkStatus } from '../../adapters/protected-files/protected-files'

/** Paths whose file details are read at once while fingerprinting the working tree. */
const STAT_BATCH_SIZE = 256

const CHANGED_SINCE_CONFIRMATION: GitWorkingTreeMutationResult = {
  ok: false,
  code: 'changed',
  message:
    'The working tree changed after you confirmed, so nothing was reverted. Review the changes and try again.',
}

const UNREADABLE_TREE: GitWorkingTreeMutationResult = {
  ok: false,
  code: 'unknown',
  message:
    'Git could not read the working tree to check it against what you confirmed, so nothing was reverted.',
}

/**
 * A changed file's mode, size and modification time, with Node's fraction of a millisecond (main's
 * `mtimeMs`): Effect's whole milliseconds would miss a second same-size edit within the same
 * millisecond. Not its change time: a chmod to the same mode or a backup tool's attribute touches
 * that without changing what the revert would undo, and must not refuse it. An edit that keeps
 * the size and restores the modification time is not caught here; Git's status and the size cover
 * every other change.
 */
async function fileDetails(root: string, gitPath: string) {
  const details = await linkStatus(platformPath().join(root, gitPath)).catch(() => null)
  return details === null
    ? `${gitPath}\0missing`
    : `${gitPath}\0${String(details.mode)}\0${String(details.size)}\0${String(details.modifiedMs)}`
}

/**
 * HEAD, the index and the working tree as one value, so a revert confirmed against one state never
 * runs against another. Status alone misses a second edit to a file that was already modified, so
 * the size and modification time of every changed or untracked file count too. Git's output is
 * hashed as it streams, with no buffer limit, so a tree with tens of thousands of untracked files
 * still gets one. When the repository hides untracked files (`keepUntracked`), the revert leaves
 * them alone, so they are not read: the value covers what will be reverted, and the setting itself.
 * Null only when Git cannot read the tree.
 */
async function workingTreeFingerprint(root: string, keepUntracked: boolean) {
  const status = sha256Hasher()
  const changed = new Set<string>()
  const changedEntries = nulSeparatedEntries((entry) => changed.add(entry))
  const [head, statusCode, changedCode] = await Promise.all([
    runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    streamGitOutput(
      root,
      [
        ...GIT_LITERAL_PATHS,
        'status',
        '--porcelain=v2',
        '-z',
        keepUntracked ? '--untracked-files=no' : '--untracked-files=all',
        '--ignored=no',
      ],
      (chunk) => status.update(chunk),
      GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
    ),
    streamGitOutput(
      root,
      [
        ...GIT_LITERAL_PATHS,
        'ls-files',
        '-z',
        '--modified',
        ...(keepUntracked ? [] : ['--others', '--exclude-standard']),
      ],
      (chunk) => changedEntries.push(chunk),
      GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
    ),
  ])
  changedEntries.end()
  if (statusCode !== 0 || changedCode !== 0) return null
  const hash = sha256Hasher()
  hash.update(keepUntracked ? 'keeps-untracked\0' : 'deletes-untracked\0')
  hash.update(head.code === 0 ? head.stdout.trim() : 'no-head')
  hash.update('\0\0')
  hash.update(status.digest('hex'))
  const paths = [...changed].sort()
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
  const root = repositoryRoot ?? projectPath
  const keepsUntrackedFiles = await untrackedFilesHidden(root)
  const candidate: GitRevertAllCandidate = {
    fingerprint: await workingTreeFingerprint(root, keepsUntrackedFiles),
    wholeRepository: repositoryRoot !== null && repositoryRoot !== projectPath,
    keepsUntrackedFiles,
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
      // Without a fingerprint nothing shows the tree is still what the person confirmed.
      if (expectedFingerprint === null) return UNREADABLE_TREE
      const root = await revertRoot(projectPath)
      // Read once and hashed into the fingerprint, so the revert does what the person confirmed.
      const keepUntracked = await untrackedFilesHidden(root)
      const current = await workingTreeFingerprint(root, keepUntracked)
      if (current === null) return UNREADABLE_TREE
      if (current !== expectedFingerprint) return CHANGED_SINCE_CONFIRMATION
      const result = await boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
        revertAllGitChanges(projectPath, keepUntracked),
      )
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      return result
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}

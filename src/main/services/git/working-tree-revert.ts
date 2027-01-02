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
import { GIT_LITERAL_PATHS, GIT_RAW_PATHS } from './status-constants'
import { invalidateVcsStatus } from './vcs-status-cache'
import { hasHeadCommit, revertAllGitChanges, workingTreeFailure } from './working-tree-service'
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

/* Whole-file Revert of the review diff: a revert of an untracked path deletes exactly that file. */
async function isSingleUntrackedFile(repoRoot: string, filePath: string) {
  const listed = await runGit(repoRoot, [
    ...GIT_LITERAL_PATHS,
    ...GIT_RAW_PATHS,
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    filePath,
  ])
  if (listed.code !== 0) return false
  const entries = listed.stdout.split('\0').filter((entry) => entry.length > 0)
  return entries.length === 1 && entries[0] === filePath
}

// `-z --name-status` prints a rename as `R<score> NUL source NUL destination NUL`.
const RENAME_SOURCE = 1
const RENAME_DESTINATION = 2

/** The source path when `filePath` is the destination of a staged rename, else null. */
async function stagedRenameSource(repoRoot: string, filePath: string) {
  const listed = await runGit(repoRoot, [
    ...GIT_RAW_PATHS,
    'diff',
    '--cached',
    '--find-renames',
    '--name-status',
    '-z',
    'HEAD',
  ])
  if (listed.code !== 0) return null
  const fields = listed.stdout.split('\0')
  for (let index = 0; index < fields.length; index += 1) {
    const status = fields[index] ?? ''
    if (status.startsWith('R') && fields[index + RENAME_DESTINATION] === filePath) {
      return fields[index + RENAME_SOURCE] ?? null
    }
    // A rename or copy carries two paths; every other status carries one.
    index += status.startsWith('R') || status.startsWith('C') ? RENAME_DESTINATION : RENAME_SOURCE
  }
  return null
}

/**
 * Paths at or under `filePath` that are untracked (ignored ones too) or staged: what a checkout
 * there would delete or overwrite.
 */
async function untrackedAt(repoRoot: string, filePath: string) {
  const [others, staged] = await Promise.all([
    entriesAt(repoRoot, filePath, '--others'),
    entriesAt(repoRoot, filePath, '--cached'),
  ])
  return others === null || staged === null ? null : [...others, ...staged]
}

async function entriesAt(repoRoot: string, filePath: string, kind: '--others' | '--cached') {
  const listed = await runGit(repoRoot, [
    ...GIT_LITERAL_PATHS,
    ...GIT_RAW_PATHS,
    'ls-files',
    kind,
    '-z',
    '--',
    filePath,
  ])
  if (listed.code !== 0) return null
  return listed.stdout.split('\0').filter((entry) => entry.length > 0)
}

/**
 * Whether restoring the tracked file `filePath` from HEAD would delete other things of the user: a
 * folder in its place holds untracked files, which `git checkout HEAD -- <path>` removes silently.
 */
async function isObstructedByFolder(repoRoot: string, filePath: string) {
  const untracked = await untrackedAt(repoRoot, filePath)
  return untracked === null || untracked.some((entry) => entry !== filePath)
}

async function revertTrackedInHead(repoRoot: string, filePath: string) {
  const objectType = await runGit(repoRoot, ['cat-file', '-t', `HEAD:${filePath}`])
  if (objectType.code !== 0) return null
  const kind = objectType.stdout.trim()
  if (kind !== 'blob' && kind !== 'commit') {
    return workingTreeFailure('unknown', `Cannot revert non-file path ${filePath}.`)
  }
  if (kind === 'blob' && (await isObstructedByFolder(repoRoot, filePath))) {
    return workingTreeFailure(
      'unknown',
      `Cannot revert ${filePath}: a folder with your files is in its place. Move it away first.`,
    )
  }
  const result = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'checkout', 'HEAD', '--', filePath])
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
  }
  return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

export async function revertFile(repoRoot: string, filePath: string) {
  if (await hasHeadCommit(repoRoot)) {
    const tracked = await revertTrackedInHead(repoRoot, filePath)
    if (tracked !== null) return tracked
  }

  const inIndex =
    (await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'ls-files', '--error-unmatch', '--', filePath]))
      .code === 0
  if (inIndex) {
    const renamedFrom = await stagedRenameSource(repoRoot, filePath)
    if (renamedFrom !== null) return revertRename(repoRoot, renamedFrom, filePath)
    const result = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'rm', '-f', '--', filePath])
    if (result.code !== 0) {
      return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
    }
    return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
  }

  if (!(await isSingleUntrackedFile(repoRoot, filePath))) {
    return workingTreeFailure('unknown', `Cannot revert non-file or missing path ${filePath}.`)
  }
  const cleanResult = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'clean', '-f', '--', filePath])
  if (cleanResult.code !== 0) {
    return workingTreeFailure(
      'unknown',
      cleanResult.stderr.trim() || `Failed to remove ${filePath}.`,
    )
  }
  return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

/** Undo a staged rename: the source comes back from HEAD and the destination goes. */
async function revertRename(repoRoot: string, source: string, destination: string) {
  // A new file created at the old name would be overwritten by the restore.
  const occupied = await untrackedAt(repoRoot, source)
  if (occupied === null || occupied.length > 0) {
    return workingTreeFailure(
      'unknown',
      `Cannot revert ${destination}: ${source} is occupied by something else.`,
    )
  }
  const removed = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'rm', '-f', '--', destination])
  if (removed.code !== 0) {
    return workingTreeFailure(
      'unknown',
      removed.stderr.trim() || `Failed to revert ${destination}.`,
    )
  }
  const restored = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'checkout', 'HEAD', '--', source])
  if (restored.code !== 0) {
    return workingTreeFailure('unknown', restored.stderr.trim() || `Failed to restore ${source}.`)
  }
  return {
    ok: true,
    message: `Reverted ${destination}.`,
  } satisfies GitWorkingTreeMutationResult
}

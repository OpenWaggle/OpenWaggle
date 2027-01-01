import type { GitWorkingTreeMutationFailure, GitWorkingTreeMutationResult } from '@shared/types/git'
import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS, GIT_RAW_PATHS } from './status-constants'

/*
 * Whole-file Stage, Unstage and Revert of the review diff. Every path is literal
 * (`GIT_LITERAL_PATHS`): a name such as `pages/[id].tsx` or `*` is never a glob, so it cannot reach
 * another file, and a revert of an untracked path deletes exactly that one file, never a directory.
 */

async function hasHeadCommit(repoRoot: string) {
  const head = await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  return head.code === 0
}

export async function stageFile(repoRoot: string, filePath: string) {
  const result = await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'add', '--', filePath])
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to stage ${filePath}.`)
  }
  return { ok: true, message: `Staged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

export async function unstageFile(repoRoot: string, filePath: string) {
  const args = (await hasHeadCommit(repoRoot))
    ? [...GIT_LITERAL_PATHS, 'reset', 'HEAD', '--', filePath]
    : [...GIT_LITERAL_PATHS, 'rm', '--cached', '--', filePath]
  const result = await runGit(repoRoot, args)
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to unstage ${filePath}.`)
  }
  return { ok: true, message: `Unstaged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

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

export function workingTreeFailure(code: GitWorkingTreeMutationFailure['code'], message: string) {
  return { ok: false, code, message } satisfies GitWorkingTreeMutationFailure
}

const HUNK_HEADER = /^@@ -(?<start>\d+)(?:,(?<count>\d+))? /gm

/** Old-side line ranges of every hunk in `patch`; an insertion (count 0) still touches its line. */
export function oldRanges(patch: string) {
  return [...patch.matchAll(HUNK_HEADER)].map((match) => {
    const start = Number(match.groups?.start ?? 0)
    const count = Number(match.groups?.count ?? 1)
    return { start, end: start + Math.max(count, 1) - 1 }
  })
}

/**
 * Whether the index still differs from HEAD inside the lines `patch` touched: a reverse apply to the
 * index failed, and this says whether that was because the index holds part of the section (so it
 * must be cleared) or holds none of it (so other staged sections stay as they are).
 */
export async function indexHoldsPartOf(repoRoot: string, filePath: string, patch: string) {
  const staged = await runGit(repoRoot, [
    ...GIT_LITERAL_PATHS,
    'diff',
    ...PINNED_DIFF_OPTIONS,
    '--cached',
    '-U0',
    '--',
    filePath,
  ])
  if (staged.code !== 0) return true
  // Output with no readable hunk header is not "nothing staged": hold the conservative answer.
  if (staged.stdout.trim().length > 0 && oldRanges(staged.stdout).length === 0) return true
  const reverted = oldRanges(patch)
  return oldRanges(staged.stdout).some((held) =>
    reverted.some((range) => held.start <= range.end && range.start <= held.end),
  )
}

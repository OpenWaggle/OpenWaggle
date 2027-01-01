import type { GitWorkingTreeMutationResult } from '@shared/types/git'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS, GIT_RAW_PATHS } from './status-constants'
import { workingTreeFailure } from './working-tree-mutation-failure'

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

export async function revertFile(repoRoot: string, filePath: string) {
  if (await hasHeadCommit(repoRoot)) {
    const objectType = await runGit(repoRoot, ['cat-file', '-t', `HEAD:${filePath}`])
    if (objectType.code === 0) {
      const kind = objectType.stdout.trim()
      if (kind !== 'blob' && kind !== 'commit') {
        return workingTreeFailure('unknown', `Cannot revert non-file path ${filePath}.`)
      }
      const result = await runGit(repoRoot, [
        ...GIT_LITERAL_PATHS,
        'checkout',
        'HEAD',
        '--',
        filePath,
      ])
      if (result.code !== 0) {
        return workingTreeFailure(
          'unknown',
          result.stderr.trim() || `Failed to revert ${filePath}.`,
        )
      }
      return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
    }
  }

  const inIndex =
    (await runGit(repoRoot, [...GIT_LITERAL_PATHS, 'ls-files', '--error-unmatch', '--', filePath]))
      .code === 0
  if (inIndex) {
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

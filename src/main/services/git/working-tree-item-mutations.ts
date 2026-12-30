import { matchBy } from '@openwaggle/ts-match'
import type {
  GitWorkingTreeMutatePayload,
  GitWorkingTreeMutationFailure,
  GitWorkingTreeMutationResult,
} from '@shared/types/git'
import { resolveRepositoryRoot } from './repository-root'
import { isGitRepository, runGit } from './shared'

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/u
const HUNK_HEADER_PREFIX = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/u
const DIFF_MARKER_PREFIX_LENGTH = 4

function workingTreeFailure(code: GitWorkingTreeMutationFailure['code'], message: string) {
  return { ok: false, code, message } satisfies GitWorkingTreeMutationFailure
}

function isSafeRepoRelativePath(filePath: string) {
  if (filePath.length === 0 || filePath.includes('\0') || filePath.includes('\\')) return false
  if (filePath.startsWith('/') || WINDOWS_DRIVE_PREFIX.test(filePath)) return false
  return !filePath.split('/').includes('..')
}

function stripPatchHeaderPrefix(raw: string, prefix: 'a/' | 'b/') {
  const withoutTimestamp = raw.split('\t')[0]?.trim() ?? ''
  const unquoted =
    withoutTimestamp.startsWith('"') && withoutTimestamp.endsWith('"')
      ? withoutTimestamp.slice(1, -1)
      : withoutTimestamp
  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted
}

function checkHeaderTarget(line: string, expectedFilePath: string) {
  if (line.startsWith('--- ')) {
    const target = stripPatchHeaderPrefix(line.slice(DIFF_MARKER_PREFIX_LENGTH), 'a/')
    if (target !== '/dev/null' && target !== expectedFilePath) return 'mismatch' as const
    return target === expectedFilePath ? ('matched' as const) : ('neutral' as const)
  }
  if (line.startsWith('+++ ')) {
    const target = stripPatchHeaderPrefix(line.slice(DIFF_MARKER_PREFIX_LENGTH), 'b/')
    if (target !== '/dev/null' && target !== expectedFilePath) return 'mismatch' as const
    return target === expectedFilePath ? ('matched' as const) : ('neutral' as const)
  }
  return 'neutral' as const
}

/**
 * Verify that `patch` is a single-file unified diff whose headers target `expectedFilePath` only.
 * Prevents a mismatched or multi-file patch from staging or reverting an unconfirmed file.
 */
export function patchTargetsOnlyFile(patch: string, expectedFilePath: string) {
  let seenDiffHeaders = 0
  let seenHunk = false
  let matchedPath = false
  let inHunk = false

  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      seenDiffHeaders += 1
      if (
        seenDiffHeaders > 1 ||
        line !== `diff --git a/${expectedFilePath} b/${expectedFilePath}`
      ) {
        return false
      }
      matchedPath = true
      inHunk = false
      continue
    }
    if (HUNK_HEADER_PREFIX.test(line)) {
      seenHunk = true
      inHunk = true
      continue
    }
    if (inHunk) continue
    const status = checkHeaderTarget(line, expectedFilePath)
    if (status === 'mismatch') return false
    if (status === 'matched') matchedPath = true
  }
  return seenHunk && matchedPath
}

async function hasHeadCommit(repoRoot: string) {
  const head = await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  return head.code === 0
}

async function stageFile(repoRoot: string, filePath: string) {
  const result = await runGit(repoRoot, ['add', '--', filePath])
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to stage ${filePath}.`)
  }
  return { ok: true, message: `Staged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

async function unstageFile(repoRoot: string, filePath: string) {
  const args = (await hasHeadCommit(repoRoot))
    ? ['reset', 'HEAD', '--', filePath]
    : ['rm', '--cached', '--', filePath]
  const result = await runGit(repoRoot, args)
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to unstage ${filePath}.`)
  }
  return { ok: true, message: `Unstaged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

async function revertFile(repoRoot: string, filePath: string) {
  const inHead =
    (await hasHeadCommit(repoRoot)) &&
    (await runGit(repoRoot, ['cat-file', '-e', `HEAD:${filePath}`])).code === 0
  if (inHead) {
    const result = await runGit(repoRoot, ['checkout', 'HEAD', '--', filePath])
    if (result.code !== 0) {
      return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
    }
    return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
  }

  const inIndex =
    (await runGit(repoRoot, ['ls-files', '--error-unmatch', '--', filePath])).code === 0
  if (inIndex) {
    const result = await runGit(repoRoot, ['rm', '-f', '--', filePath])
    if (result.code !== 0) {
      return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
    }
    return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
  }

  const cleanResult = await runGit(repoRoot, ['clean', '-fd', '--', filePath])
  if (cleanResult.code !== 0) {
    return workingTreeFailure(
      'unknown',
      cleanResult.stderr.trim() || `Failed to remove ${filePath}.`,
    )
  }
  return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

function validateAndNormalizePatch(filePath: string, patch: string | undefined) {
  if (!patch || patch.trim().length === 0) {
    return { ok: false as const, error: 'Missing patch for partial change operation.' }
  }
  if (!patchTargetsOnlyFile(patch, filePath)) {
    return {
      ok: false as const,
      error: `Patch does not exclusively target ${filePath}.`,
    }
  }
  return { ok: true as const, normalized: patch.endsWith('\n') ? patch : `${patch}\n` }
}

async function applyHunkPatch(
  repoRoot: string,
  filePath: string,
  patch: string | undefined,
  args: readonly string[],
  successMessage: string,
  failureMessage: string,
) {
  const checked = validateAndNormalizePatch(filePath, patch)
  if (!checked.ok) return workingTreeFailure('unknown', checked.error)
  const result = await runGit(repoRoot, [...args], { input: checked.normalized })
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || failureMessage)
  }
  return { ok: true, message: successMessage } satisfies GitWorkingTreeMutationResult
}

async function revertHunk(repoRoot: string, filePath: string, patch: string | undefined) {
  const checked = validateAndNormalizePatch(filePath, patch)
  if (!checked.ok) return workingTreeFailure('unknown', checked.error)

  // Try reversing both index and working tree first so a staged change is never left staged in the
  // index after the user confirms reverting it. Fall back to worktree-only when the change is unstaged.
  const indexResult = await runGit(
    repoRoot,
    ['apply', '--index', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: checked.normalized },
  )
  if (indexResult.code === 0) {
    return {
      ok: true,
      message: `Reverted change in ${filePath}.`,
    } satisfies GitWorkingTreeMutationResult
  }

  const worktreeResult = await runGit(
    repoRoot,
    ['apply', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: checked.normalized },
  )
  if (worktreeResult.code === 0) {
    return {
      ok: true,
      message: `Reverted change in ${filePath}.`,
    } satisfies GitWorkingTreeMutationResult
  }
  return workingTreeFailure(
    'unknown',
    worktreeResult.stderr.trim() ||
      indexResult.stderr.trim() ||
      `Failed to revert change in ${filePath}.`,
  )
}

/** Stage, unstage, or revert a single file or a single diff section in `projectPath`. */
export async function mutateWorkingTreeItem(
  projectPath: string,
  payload: GitWorkingTreeMutatePayload,
) {
  if (!(await isGitRepository(projectPath))) {
    return workingTreeFailure('not-git-repo', 'Selected folder is not a Git repository.')
  }
  if (!isSafeRepoRelativePath(payload.filePath)) {
    return workingTreeFailure('unknown', 'Invalid file path.')
  }
  const repoRoot = (await resolveRepositoryRoot(projectPath)) ?? projectPath

  return matchBy(payload, 'action')
    .returnType<Promise<GitWorkingTreeMutationResult>>()
    .with('stage-file', ({ filePath }) => stageFile(repoRoot, filePath))
    .with('unstage-file', ({ filePath }) => unstageFile(repoRoot, filePath))
    .with('revert-file', ({ filePath }) => revertFile(repoRoot, filePath))
    .with('stage-hunk', ({ filePath, patch }) =>
      applyHunkPatch(
        repoRoot,
        filePath,
        patch,
        ['apply', '--cached', '--unidiff-zero', '--whitespace=nowarn', '-'],
        `Staged change in ${filePath}.`,
        `Failed to stage change in ${filePath}.`,
      ),
    )
    .with('unstage-hunk', ({ filePath, patch }) =>
      applyHunkPatch(
        repoRoot,
        filePath,
        patch,
        ['apply', '--cached', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
        `Unstaged change in ${filePath}.`,
        `Failed to unstage change in ${filePath}.`,
      ),
    )
    .with('revert-hunk', ({ filePath, patch }) => revertHunk(repoRoot, filePath, patch))
    .exhaustive()
}

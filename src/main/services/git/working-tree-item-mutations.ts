import { matchBy } from '@openwaggle/ts-match'
import type { GitWorkingTreeMutatePayload, GitWorkingTreeMutationResult } from '@shared/types/git'
import { namedGroups } from '@shared/utils/regex-named-groups'
import { resolveRepositoryRoot } from './repository-root'
import { isGitRepository, runGit } from './shared'
import { revertFile } from './working-tree-revert'
import { stageFile, unstageFile, workingTreeFailure } from './working-tree-service'
import { GIT_LITERAL_PATHS } from './status-constants'
import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/u
const HUNK_HEADER_RE =
  /^@@ -(?<oldStart>\d+)(?:,(?<oldCount>\d+))? \+(?<newStart>\d+)(?:,(?<newCount>\d+))? @@/u
const DIFF_MARKER_PREFIX_LENGTH = 4
const DECIMAL_RADIX = 10
const FORBIDDEN_HEADER_PREFIXES = [
  'rename from ',
  'rename to ',
  'copy from ',
  'copy to ',
  'GIT binary patch',
  'Binary files ',
] as const

export function isSafeRepoRelativePath(filePath: string) {
  if (filePath.length === 0 || filePath.includes('\0') || filePath.includes('\\')) return false
  if (filePath.startsWith('/') || WINDOWS_DRIVE_PREFIX.test(filePath)) return false
  const segments = filePath.split('/')
  return !segments.some((segment) => segment === '' || segment === '.' || segment === '..')
}

function stripPatchHeaderPrefix(raw: string, prefix: 'a/' | 'b/') {
  const withoutTimestamp = raw.split('\t')[0]?.trim() ?? ''
  const unquoted =
    withoutTimestamp.startsWith('"') && withoutTimestamp.endsWith('"')
      ? withoutTimestamp.slice(1, -1)
      : withoutTimestamp
  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted
}

function checkHeaderLine(line: string, expectedFilePath: string) {
  if (FORBIDDEN_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix))) {
    return 'reject' as const
  }
  if (line.startsWith('diff --git ')) {
    return line === `diff --git a/${expectedFilePath} b/${expectedFilePath}`
      ? ('diff-header' as const)
      : ('reject' as const)
  }
  if (line.startsWith('--- ')) {
    const target = stripPatchHeaderPrefix(line.slice(DIFF_MARKER_PREFIX_LENGTH), 'a/')
    if (target !== '/dev/null' && target !== expectedFilePath) return 'reject' as const
    return target === expectedFilePath ? ('matched' as const) : ('neutral' as const)
  }
  if (line.startsWith('+++ ')) {
    const target = stripPatchHeaderPrefix(line.slice(DIFF_MARKER_PREFIX_LENGTH), 'b/')
    if (target !== '/dev/null' && target !== expectedFilePath) return 'reject' as const
    return target === expectedFilePath ? ('matched' as const) : ('neutral' as const)
  }
  return 'neutral' as const
}

function validateHunkBody(
  bodyLines: readonly string[],
  expectedOldCount: number,
  expectedNewCount: number,
) {
  let seenOld = 0
  let seenNew = 0
  const lastIndex = bodyLines.length - 1
  for (let index = 0; index < bodyLines.length; index += 1) {
    const line = bodyLines[index] ?? ''
    if (line === '' && index === lastIndex) continue
    if (line.startsWith('\\')) continue
    if (line.startsWith(' ')) {
      seenOld += 1
      seenNew += 1
      continue
    }
    if (line.startsWith('-')) {
      seenOld += 1
      continue
    }
    if (line.startsWith('+')) {
      seenNew += 1
      continue
    }
    return false
  }
  return seenOld === expectedOldCount && seenNew === expectedNewCount
}

/**
 * Strictly verify that `patch` is a single-file, single-hunk unified diff targeting
 * `expectedFilePath` only, with exact hunk line counts and no post-hunk headers or renames.
 */
export function patchTargetsOnlyFile(patch: string, expectedFilePath: string) {
  const lines = patch.split('\n')
  let seenDiffHeaders = 0
  let matchedPath = false

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const hunkMatch = namedGroups(HUNK_HEADER_RE.exec(line), ['oldCount', 'newCount'])
    if (hunkMatch !== null) {
      if (!matchedPath) return false
      const oldCount =
        hunkMatch.oldCount === undefined ? 1 : Number.parseInt(hunkMatch.oldCount, DECIMAL_RADIX)
      const newCount =
        hunkMatch.newCount === undefined ? 1 : Number.parseInt(hunkMatch.newCount, DECIMAL_RADIX)
      return validateHunkBody(lines.slice(index + 1), oldCount, newCount)
    }
    const status = checkHeaderLine(line, expectedFilePath)
    if (status === 'reject') return false
    if (status === 'diff-header') {
      seenDiffHeaders += 1
      if (seenDiffHeaders > 1) return false
      matchedPath = true
      continue
    }
    if (status === 'matched') matchedPath = true
  }
  return false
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

  // Reverse both sides at once when the change is staged exactly as it sits in the working tree.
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

  // A partly staged file fails the combined apply ("does not match index"). The working tree must
  // lose the change; the index loses it too when it holds it, so a later commit cannot bring it back.
  const worktreeResult = await runGit(
    repoRoot,
    ['apply', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: checked.normalized },
  )
  if (worktreeResult.code !== 0) {
    return workingTreeFailure(
      'unknown',
      worktreeResult.stderr.trim() ||
        indexResult.stderr.trim() ||
        `Failed to revert change in ${filePath}.`,
    )
  }
  const cachedResult = await runGit(
    repoRoot,
    ['apply', '--cached', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: checked.normalized },
  )
  if (cachedResult.code !== 0 && (await indexHoldsPartOf(repoRoot, filePath, checked.normalized))) {
    // The index holds only part of this section (a staged and an unstaged line side by side), so
    // the patch does not fit it. Leave the file's changes unstaged rather than keep the reverted line staged.
    const unstaged = await unstageFile(repoRoot, filePath)
    if (!unstaged.ok) return unstaged
  }
  return {
    ok: true,
    message: `Reverted change in ${filePath}.`,
  } satisfies GitWorkingTreeMutationResult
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

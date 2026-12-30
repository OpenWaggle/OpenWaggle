import { matchBy } from '@openwaggle/ts-match'
import type {
  GitWorkingTreeMutatePayload,
  GitWorkingTreeMutationFailure,
  GitWorkingTreeMutationResult,
} from '@shared/types/git'
import { isGitRepository, runGit } from './shared'

function workingTreeFailure(code: GitWorkingTreeMutationFailure['code'], message: string) {
  return { ok: false, code, message } satisfies GitWorkingTreeMutationFailure
}

function isSafeRepoRelativePath(filePath: string) {
  if (filePath.length === 0 || filePath.includes('\0')) return false
  if (filePath.startsWith('/') || filePath.startsWith('\\')) return false
  return !filePath.split('/').includes('..')
}

async function hasHeadCommit(projectPath: string) {
  const head = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  return head.code === 0
}

async function stageFile(projectPath: string, filePath: string) {
  const result = await runGit(projectPath, ['add', '--', filePath])
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to stage ${filePath}.`)
  }
  return { ok: true, message: `Staged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

async function unstageFile(projectPath: string, filePath: string) {
  const args = (await hasHeadCommit(projectPath))
    ? ['reset', 'HEAD', '--', filePath]
    : ['rm', '--cached', '--', filePath]
  const result = await runGit(projectPath, args)
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || `Failed to unstage ${filePath}.`)
  }
  return { ok: true, message: `Unstaged ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

async function revertFile(projectPath: string, filePath: string) {
  const inHead =
    (await hasHeadCommit(projectPath)) &&
    (await runGit(projectPath, ['cat-file', '-e', `HEAD:${filePath}`])).code === 0
  if (inHead) {
    const result = await runGit(projectPath, ['checkout', 'HEAD', '--', filePath])
    if (result.code !== 0) {
      return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
    }
    return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
  }

  const inIndex =
    (await runGit(projectPath, ['ls-files', '--error-unmatch', '--', filePath])).code === 0
  if (inIndex) {
    const result = await runGit(projectPath, ['rm', '-f', '--', filePath])
    if (result.code !== 0) {
      return workingTreeFailure('unknown', result.stderr.trim() || `Failed to revert ${filePath}.`)
    }
    return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
  }

  const cleanResult = await runGit(projectPath, ['clean', '-fd', '--', filePath])
  if (cleanResult.code !== 0) {
    return workingTreeFailure(
      'unknown',
      cleanResult.stderr.trim() || `Failed to remove ${filePath}.`,
    )
  }
  return { ok: true, message: `Reverted ${filePath}.` } satisfies GitWorkingTreeMutationResult
}

async function applyHunkPatch(
  projectPath: string,
  patch: string | undefined,
  args: readonly string[],
  successMessage: string,
  failureMessage: string,
) {
  if (!patch || patch.trim().length === 0) {
    return workingTreeFailure('unknown', 'Missing patch for partial change operation.')
  }
  const normalized = patch.endsWith('\n') ? patch : `${patch}\n`
  const result = await runGit(projectPath, [...args], { input: normalized })
  if (result.code !== 0) {
    return workingTreeFailure('unknown', result.stderr.trim() || failureMessage)
  }
  return { ok: true, message: successMessage } satisfies GitWorkingTreeMutationResult
}

async function revertHunk(projectPath: string, filePath: string, patch: string | undefined) {
  if (!patch || patch.trim().length === 0) {
    return workingTreeFailure('unknown', 'Missing patch for partial revert.')
  }
  const normalized = patch.endsWith('\n') ? patch : `${patch}\n`
  const worktreeResult = await runGit(
    projectPath,
    ['apply', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: normalized },
  )
  if (worktreeResult.code === 0) {
    return {
      ok: true,
      message: `Reverted change in ${filePath}.`,
    } satisfies GitWorkingTreeMutationResult
  }
  // When the change is staged in the index, reverse both index and working tree together.
  const indexResult = await runGit(
    projectPath,
    ['apply', '--index', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
    { input: normalized },
  )
  if (indexResult.code === 0) {
    return {
      ok: true,
      message: `Reverted change in ${filePath}.`,
    } satisfies GitWorkingTreeMutationResult
  }
  return workingTreeFailure(
    'unknown',
    indexResult.stderr.trim() ||
      worktreeResult.stderr.trim() ||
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

  return matchBy(payload, 'action')
    .returnType<Promise<GitWorkingTreeMutationResult>>()
    .with('stage-file', ({ filePath }) => stageFile(projectPath, filePath))
    .with('unstage-file', ({ filePath }) => unstageFile(projectPath, filePath))
    .with('revert-file', ({ filePath }) => revertFile(projectPath, filePath))
    .with('stage-hunk', ({ filePath, patch }) =>
      applyHunkPatch(
        projectPath,
        patch,
        ['apply', '--cached', '--unidiff-zero', '--whitespace=nowarn', '-'],
        `Staged change in ${filePath}.`,
        `Failed to stage change in ${filePath}.`,
      ),
    )
    .with('unstage-hunk', ({ filePath, patch }) =>
      applyHunkPatch(
        projectPath,
        patch,
        ['apply', '--cached', '--reverse', '--unidiff-zero', '--whitespace=nowarn', '-'],
        `Unstaged change in ${filePath}.`,
        `Failed to unstage change in ${filePath}.`,
      ),
    )
    .with('revert-hunk', ({ filePath, patch }) => revertHunk(projectPath, filePath, patch))
    .exhaustive()
}

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { type GitExecResult, type RunGitOptions, runGit } from './run-git'
import { WITHOUT_LFS_DOWNLOADS } from './workspace-handoff-lfs-downloads'
import {
  checkedOutElsewhere,
  runWorktreeGit,
  throwIfGitAborted,
  type WorktreeCreateOptions,
} from './worktree-git'
import { worktreeFailure } from './worktree-failures'
import { parseWorktreeList } from './worktree-list'
import { releaseLocksOfMissingWorktrees, unlockAbortedBirthWorktree } from './worktree-session-lock'

const logger = createLogger('worktree-add')
const MAX_PROGRESS_PERCENT = 100
const MIN_PROGRESS_PERCENT = 0
const DECIMAL_RADIX = 10
const TAIL_KEEP_CHARS = 80
const CHECKOUT_PROGRESS_RE = /(?:Updating files|Filtering content):\s+(\d{1,3})%/gu

function clampPercent(value: number) {
  if (value < MIN_PROGRESS_PERCENT) return MIN_PROGRESS_PERCENT
  if (value > MAX_PROGRESS_PERCENT) return MAX_PROGRESS_PERCENT
  return value
}

/**
 * Extracts the latest checkout progress percentage from Git `--progress` stderr output
 * (`Updating files:  42% (123/292)` or `Filtering content: 80% (...)`), or null when none.
 */
export function parseGitCheckoutProgress(text: string) {
  let latest: number | null = null
  for (const match of text.matchAll(CHECKOUT_PROGRESS_RE)) {
    const raw = match[1]
    if (!raw) continue
    const parsed = Number.parseInt(raw, DECIMAL_RADIX)
    if (!Number.isNaN(parsed)) latest = clampPercent(parsed)
  }
  return latest
}

/**
 * Tracks streaming Git stderr chunks and invokes `onProgress` whenever checkout progress advances.
 * Keeps a short sliding buffer so percentages split across chunk boundaries still match.
 */
export function createCheckoutProgressTracker(onProgress: (percentage: number) => void) {
  let tail = ''
  let lastReported = -1
  return {
    feed(chunk: string) {
      const combined = tail + chunk
      const parsed = parseGitCheckoutProgress(combined)
      if (parsed !== null && parsed > lastReported) {
        lastReported = parsed
        onProgress(parsed)
      }
      tail = combined.slice(-TAIL_KEEP_CHARS)
    },
  }
}

export function worktreePathExists(projectPath: string, targetPath: string) {
  const resolved = platformPath().resolve(projectPath, targetPath)
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.exists(resolved)).pipe(
      Effect.catch(() => Effect.succeed(false)),
    ),
  )
}

/**
 * Best-effort cleanup of a newly created (or half-checked-out) worktree after birth cancellation.
 * Only removes a worktree and branch that this birth just created, so cancelling a first send
 * leaves no orphan locked worktrees or dangling branches on disk.
 */
export function buildWorktreeAddArgs(input: {
  readonly createsBranch: boolean
  readonly branch: string
  readonly worktreePath: string
  readonly baseRef: string
  readonly checkoutWorkerArgs: readonly string[]
  readonly options: WorktreeCreateOptions
}) {
  const progressArgs = input.options.onCheckoutProgress ? ['--no-quiet'] : []
  const addArgs = input.createsBranch
    ? [
        'worktree',
        'add',
        ...progressArgs,
        '--no-track',
        '-b',
        input.branch,
        input.worktreePath,
        input.baseRef,
      ]
    : ['worktree', 'add', ...progressArgs, input.worktreePath, input.branch]
  return [
    ...(input.options.withoutLfsDownloads ? WITHOUT_LFS_DOWNLOADS : []),
    ...input.checkoutWorkerArgs,
    ...addArgs,
  ]
}

export async function cleanupAbortedWorktree(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly createdBranch: boolean
}) {
  const { projectPath, worktreePath, branch, createdBranch } = input
  const resolvedWorktreePath = platformPath().resolve(projectPath, worktreePath)
  try {
    await unlockAbortedBirthWorktree(projectPath, resolvedWorktreePath)
    const removed = await runGit(projectPath, ['worktree', 'remove', '--force', worktreePath])
    if (removed.code !== 0) {
      await runPlatformEffect(
        FileSystem.FileSystem.use((fs) =>
          fs.remove(resolvedWorktreePath, { recursive: true, force: true }),
        ).pipe(Effect.catch(() => Effect.void)),
      )
      await runGit(projectPath, ['worktree', 'prune'])
    }
    if (createdBranch) {
      await runGit(projectPath, ['update-ref', '-d', `refs/heads/${branch}`])
    }
  } catch (error) {
    logger.warn('Could not clean up aborted worktree birth', {
      projectPath,
      worktreePath,
      branch,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

async function pruneMissingWorktrees(projectPath: string, signal?: AbortSignal) {
  await releaseLocksOfMissingWorktrees(projectPath)
  const prune = await runWorktreeGit(projectPath, ['worktree', 'prune'], signal)
  throwIfGitAborted(signal, prune)
}

async function verifyExistingBranchForWorktree(
  projectPath: string,
  branch: string,
  worktreePath: string,
  options: WorktreeCreateOptions,
) {
  if (options.requireNewBranch) {
    return worktreeFailure(
      'branch-exists',
      `Branch "${branch}" already exists. Choose a different branch name.`,
    )
  }
  return checkedOutElsewhere(projectPath, branch, worktreePath, options.signal)
}

export async function verifyExistingBranchWithLazyPrune(
  projectPath: string,
  branch: string,
  worktreePath: string,
  options: WorktreeCreateOptions,
  pruneState: { pruned: boolean },
) {
  const first = await verifyExistingBranchForWorktree(projectPath, branch, worktreePath, options)
  if (first?.code !== 'branch-checked-out-elsewhere' || pruneState.pruned) return first
  await pruneMissingWorktrees(projectPath, options.signal)
  pruneState.pruned = true
  return verifyExistingBranchForWorktree(projectPath, branch, worktreePath, options)
}

async function runWorktreeAddCommand(
  projectPath: string,
  args: string[],
  options: WorktreeCreateOptions,
) {
  if (!options.onCheckoutProgress) {
    return runWorktreeGit(projectPath, args, options.signal)
  }
  const tracker = createCheckoutProgressTracker(options.onCheckoutProgress)
  const gitOptions: RunGitOptions = {
    ...(options.signal ? { signal: options.signal } : {}),
    env: { GIT_PROGRESS_DELAY: '0' },
    onStderrChunk: (chunk) => tracker.feed(chunk),
  }
  return runGit(projectPath, args, gitOptions)
}

async function shouldRetryAddAfterPrune(projectPath: string, worktreePath: string, stderr: string) {
  if (/already registered|missing.*worktree/iu.test(stderr)) return true
  if (await worktreePathExists(projectPath, worktreePath)) return false
  const listed = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  return listed.code === 0 && parseWorktreeList(listed.stdout).some((entry) => entry.prunable)
}

async function handleAbortIfNeeded(input: {
  readonly result: GitExecResult
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly createsBranch: boolean
  readonly existedBefore: boolean
  readonly signal?: AbortSignal
}) {
  if (!input.result.aborted && !input.signal?.aborted) return
  if (!input.existedBefore) {
    await cleanupAbortedWorktree({
      projectPath: input.projectPath,
      worktreePath: input.worktreePath,
      branch: input.branch,
      createdBranch: input.createsBranch,
    })
  }
  throwIfGitAborted(input.signal, input.result)
}

export async function runWorktreeAddWithLazyPrune(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly createsBranch: boolean
  readonly existedBefore: boolean
  readonly args: string[]
  readonly options: WorktreeCreateOptions
  readonly pruneState: { pruned: boolean }
}) {
  let result = await runWorktreeAddCommand(input.projectPath, input.args, input.options)
  await handleAbortIfNeeded({
    result,
    projectPath: input.projectPath,
    worktreePath: input.worktreePath,
    branch: input.branch,
    createsBranch: input.createsBranch,
    existedBefore: input.existedBefore,
    ...(input.options.signal ? { signal: input.options.signal } : {}),
  })
  if (
    result.code !== 0 &&
    !input.pruneState.pruned &&
    (await shouldRetryAddAfterPrune(input.projectPath, input.worktreePath, result.stderr))
  ) {
    await pruneMissingWorktrees(input.projectPath, input.options.signal)
    input.pruneState.pruned = true
    result = await runWorktreeAddCommand(input.projectPath, input.args, input.options)
    await handleAbortIfNeeded({
      result,
      projectPath: input.projectPath,
      worktreePath: input.worktreePath,
      branch: input.branch,
      createsBranch: input.createsBranch,
      existedBefore: input.existedBefore,
      ...(input.options.signal ? { signal: input.options.signal } : {}),
    })
  }
  return result
}

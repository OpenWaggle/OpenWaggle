import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import { osPlatform } from '../platform/platform-info'
import { exitedCleanly, runChildProcess } from './child-process-run'
import { type GitExecResult, runGit } from './run-git'
import { cleanupAbortedWorktree, runWorktreeAddWithLazyPrune } from './worktree-add'
import { collectCloneableTopLevelEntries } from './worktree-fast-checkout-plan'
import { runWorktreeGit, throwIfGitAborted, type WorktreeCreateOptions } from './worktree-git'

const logger = createLogger('worktree-fast-checkout')
const CHECKOUT_COMPLETE_PERCENT = 100
const CLONE_TIMEOUT_MS = 30_000
const OK_GIT_RESULT = { code: 0, stdout: '', stderr: '' } as const satisfies GitExecResult

async function copyEntriesWithApfsClone(
  projectPath: string,
  worktreePath: string,
  entries: readonly string[],
  signal?: AbortSignal,
) {
  const path = platformPath()
  const resolvedTarget = path.resolve(projectPath, worktreePath)
  const sources = entries.map((entry) => path.join(projectPath, entry))
  const result = await runChildProcess('/bin/cp', ['-cR', ...sources, resolvedTarget], {
    cwd: projectPath,
    timeoutMs: CLONE_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  })
  return exitedCleanly(result)
}

async function materializeCheckoutIndex(
  resolvedWorktree: string,
  cloneSucceeded: boolean,
  hasRemaining: boolean,
  signal?: AbortSignal,
) {
  if (!cloneSucceeded) {
    const fallback = await runWorktreeGit(resolvedWorktree, ['checkout-index', '-a', '-f'], signal)
    throwIfGitAborted(signal, fallback)
    return fallback
  }
  if (!hasRemaining) return OK_GIT_RESULT
  // `checkout-index -a -q` skips already-cloned files in C without piping paths through stdout/stdin.
  // Git still returns exit code 1 whenever any entry already exists, so real errors surface via
  // stderr/timeout/execution failure or missing files caught by `git status` below.
  const remainder = await runWorktreeGit(resolvedWorktree, ['checkout-index', '-a', '-q'], signal)
  throwIfGitAborted(signal, remainder)
  if (remainder.timedOut || remainder.executionFailed || remainder.stderr.trim().length > 0) {
    return remainder.code === 0 ? { ...remainder, code: 1 } : remainder
  }
  return OK_GIT_RESULT
}

async function finalizeFastCheckoutTree(
  resolvedWorktree: string,
  cloneSucceeded: boolean,
  hasRemaining: boolean,
  signal?: AbortSignal,
) {
  const materialized = await materializeCheckoutIndex(
    resolvedWorktree,
    cloneSucceeded,
    hasRemaining,
    signal,
  )
  if (materialized.code !== 0) return materialized
  const refresh = await runWorktreeGit(
    resolvedWorktree,
    ['update-index', '-q', '--refresh'],
    signal,
  )
  throwIfGitAborted(signal, refresh)
  const verify = await runWorktreeGit(
    resolvedWorktree,
    ['status', '--porcelain=v1', '--untracked-files=no'],
    signal,
  )
  throwIfGitAborted(signal, verify)
  if (verify.code !== 0 || verify.stdout.trim().length > 0) {
    const reset = await runWorktreeGit(resolvedWorktree, ['reset', '--hard', 'HEAD'], signal)
    throwIfGitAborted(signal, reset)
    return reset
  }
  return OK_GIT_RESULT
}

async function populateFastCheckoutTree(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly cloneable: readonly string[]
  readonly hasRemaining: boolean
  readonly options: WorktreeCreateOptions
}) {
  const { projectPath, worktreePath, branch, options } = input
  const resolvedWorktree = platformPath().resolve(projectPath, worktreePath)
  const cleanup = () =>
    cleanupAbortedWorktree({ projectPath, worktreePath, branch, createdBranch: true })
  try {
    // `--no-checkout` leaves the new worktree without an index; populate it from HEAD so
    // `checkout-index`, `update-index --refresh`, and `status` compare against the real tree.
    const readTree = await runWorktreeGit(resolvedWorktree, ['read-tree', 'HEAD'], options.signal)
    throwIfGitAborted(options.signal, readTree)
    if (readTree.code !== 0) {
      await cleanup()
      return null
    }
    const cloneSucceeded = await copyEntriesWithApfsClone(
      projectPath,
      worktreePath,
      input.cloneable,
      options.signal,
    )
    if (!cloneSucceeded && !options.signal?.aborted) {
      logger.debug('APFS copy-on-write clone unavailable; falling back to git checkout-index', {
        projectPath,
        worktreePath,
      })
    }
    options.signal?.throwIfAborted()
    const finalized = await finalizeFastCheckoutTree(
      resolvedWorktree,
      cloneSucceeded,
      input.hasRemaining,
      options.signal,
    )
    if (finalized.code === 0) {
      options.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
      return finalized
    }
    logger.debug('Fast APFS worktree finalization failed; falling back to standard checkout', {
      projectPath,
      worktreePath,
      code: finalized.code,
    })
    await cleanup()
    return null
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      await cleanup()
      throw error
    }
    const fallback = await runGit(resolvedWorktree, ['reset', '--hard', 'HEAD'])
    if (fallback.code === 0) {
      options.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
      return fallback
    }
    await cleanup()
    return null
  }
}

/**
 * Accelerates brand-new worktree creation on macOS APFS by registering the worktree with
 * `--no-checkout`, copy-on-write cloning clean tracked top-level entries from `projectPath`,
 * and materializing only excluded or changed files via `git checkout-index -a -q`.
 * Returns `null` when the fast path cannot complete so callers fall back to standard checkout.
 */
export async function tryFastApfsWorktreeAdd(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly baseRef: string
  readonly targetCommit: string
  readonly checkoutWorkerArgs: readonly string[]
  readonly options: WorktreeCreateOptions
  readonly pruneState: { pruned: boolean }
}) {
  if (osPlatform() !== 'darwin') return null
  const plan = await collectCloneableTopLevelEntries(
    input.projectPath,
    input.targetCommit,
    input.options.signal,
  )
  if (!plan) return null

  const registered = await runWorktreeAddWithLazyPrune({
    projectPath: input.projectPath,
    worktreePath: input.worktreePath,
    branch: input.branch,
    createsBranch: true,
    existedBefore: false,
    args: [
      ...input.checkoutWorkerArgs,
      'worktree',
      'add',
      '--no-checkout',
      '--no-track',
      '-b',
      input.branch,
      input.worktreePath,
      input.baseRef,
    ],
    options: input.options,
    pruneState: input.pruneState,
  })
  if (registered.code !== 0) return registered
  return populateFastCheckoutTree({
    projectPath: input.projectPath,
    worktreePath: input.worktreePath,
    branch: input.branch,
    cloneable: plan.cloneable,
    hasRemaining: plan.hasRemaining,
    options: input.options,
  })
}

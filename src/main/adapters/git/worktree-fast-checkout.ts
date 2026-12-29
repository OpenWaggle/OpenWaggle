import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { osPlatform } from '../platform/platform-info'
import { exitedCleanly, runChildProcess } from './child-process-run'
import { type GitExecResult, runGit } from './run-git'
import {
  cleanupAbortedWorktree,
  runWorktreeAddWithLazyPrune,
  worktreePathExists,
} from './worktree-add'
import { runWorktreeGit, throwIfGitAborted, type WorktreeCreateOptions } from './worktree-git'

const logger = createLogger('worktree-fast-checkout')
const CHECKOUT_COMPLETE_PERCENT = 100
const CLONE_TIMEOUT_MS = 30_000
const STATUS_CODE_LENGTH = 2
const STATUS_PREFIX_LENGTH = 3
const WARM_POOL_SEGMENT_RE = /(?:^|\/)\.warm-pool(?:\/|$)/u

/** Whether `worktreePath` lives inside OpenWaggle's internal pre-warmed worktree staging folder. */
export function isWarmPoolWorktreePath(worktreePath: string) {
  const normalized = worktreePath.replaceAll('\\', '/')
  return WARM_POOL_SEGMENT_RE.test(normalized)
}

function topLevelSegment(relativePath: string) {
  const normalized = relativePath.replace(/^\/+/u, '').replaceAll('\\', '/')
  const slash = normalized.indexOf('/')
  return slash === -1 ? normalized : normalized.slice(0, slash)
}

function parseNullSeparatedTopLevels(stdout: string, skipStatusPrefix: boolean) {
  const names = new Set<string>()
  const entries = stdout.split('\0')
  let index = 0
  while (index < entries.length) {
    const entry = entries[index] ?? ''
    index += 1
    if (!entry) continue
    if (skipStatusPrefix) {
      const status = entry.slice(0, STATUS_CODE_LENGTH)
      const filePath = entry.slice(STATUS_PREFIX_LENGTH)
      if (filePath) names.add(topLevelSegment(filePath))
      // Rename/copy entries carry a second NUL-delimited original path.
      if (status.includes('R') || status.includes('C')) {
        const orig = entries[index] ?? ''
        index += 1
        if (orig) names.add(topLevelSegment(orig))
      }
    } else {
      names.add(topLevelSegment(entry))
    }
  }
  return names
}

async function hasLfsOrCustomFilters(projectPath: string) {
  const path = platformPath()
  const attrsPath = path.join(projectPath, '.gitattributes')
  const text = await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFileString(attrsPath)).pipe(
      Effect.catch(() => Effect.succeed('')),
    ),
  )
  return /\bfilter\s*=/iu.test(text)
}

async function collectCloneableTopLevelEntries(input: {
  readonly projectPath: string
  readonly targetCommit: string
  readonly signal?: AbortSignal
}) {
  const { projectPath, targetCommit, signal } = input
  const [hasSubmodules, hasFilters, headRes, treeRes, statusRes] = await Promise.all([
    worktreePathExists(projectPath, '.gitmodules'),
    hasLfsOrCustomFilters(projectPath),
    runWorktreeGit(projectPath, ['rev-parse', '--verify', 'HEAD'], signal),
    runWorktreeGit(projectPath, ['ls-tree', '--name-only', '-z', 'HEAD'], signal),
    runWorktreeGit(
      projectPath,
      ['status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=normal'],
      signal,
    ),
  ])
  throwIfGitAborted(signal, headRes)
  throwIfGitAborted(signal, treeRes)
  throwIfGitAborted(signal, statusRes)
  if (
    hasSubmodules ||
    hasFilters ||
    headRes.code !== 0 ||
    treeRes.code !== 0 ||
    statusRes.code !== 0
  ) {
    return null
  }
  const excluded = parseNullSeparatedTopLevels(statusRes.stdout, true)
  excluded.add('.git')
  if (headRes.stdout.trim() !== targetCommit) {
    const diffRes = await runWorktreeGit(
      projectPath,
      ['diff', '--name-only', '-z', 'HEAD', targetCommit],
      signal,
    )
    throwIfGitAborted(signal, diffRes)
    if (diffRes.code !== 0) return null
    for (const changed of parseNullSeparatedTopLevels(diffRes.stdout, false)) {
      excluded.add(changed)
    }
  }
  const topLevel = treeRes.stdout.split('\0').filter((entry) => entry.length > 0)
  const cloneable = topLevel.filter((entry) => !excluded.has(entry))
  return cloneable.length > 0
    ? { cloneable, hasRemaining: cloneable.length < topLevel.length }
    : null
}

async function copyEntriesWithApfsClone(
  projectPath: string,
  worktreePath: string,
  entries: readonly string[],
) {
  const path = platformPath()
  const resolvedTarget = path.resolve(projectPath, worktreePath)
  const sources = entries.map((entry) => path.join(projectPath, entry))
  const result = await runChildProcess('/bin/cp', ['-cR', ...sources, resolvedTarget], {
    cwd: projectPath,
    timeoutMs: CLONE_TIMEOUT_MS,
  })
  return exitedCleanly(result)
}

async function materializeRemainingFiles(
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
  if (!hasRemaining) return { code: 0, stdout: '', stderr: '' } satisfies GitExecResult
  const remainder = await runWorktreeGit(resolvedWorktree, ['checkout-index', '-a'], signal)
  throwIfGitAborted(signal, remainder)
  return remainder
}

async function finalizeFastCheckoutTree(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly cloneSucceeded: boolean
  readonly hasRemaining: boolean
  readonly signal?: AbortSignal
}) {
  const resolvedWorktree = platformPath().resolve(input.projectPath, input.worktreePath)
  const materialized = await materializeRemainingFiles(
    resolvedWorktree,
    input.cloneSucceeded,
    input.hasRemaining,
    input.signal,
  )
  if (materialized.code !== 0) return materialized
  const refresh = await runWorktreeGit(
    resolvedWorktree,
    ['update-index', '-q', '--refresh'],
    input.signal,
  )
  throwIfGitAborted(input.signal, refresh)
  const verify = await runWorktreeGit(
    resolvedWorktree,
    ['status', '--porcelain=v1', '--untracked-files=no'],
    input.signal,
  )
  throwIfGitAborted(input.signal, verify)
  if (verify.code !== 0 || verify.stdout.trim().length > 0) {
    const reset = await runWorktreeGit(resolvedWorktree, ['reset', '--hard', 'HEAD'], input.signal)
    throwIfGitAborted(input.signal, reset)
    return reset
  }
  return { code: 0, stdout: '', stderr: '' } satisfies GitExecResult
}

async function populateFastCheckoutTree(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly cloneable: readonly string[]
  readonly hasRemaining: boolean
  readonly options: WorktreeCreateOptions
}) {
  try {
    const cloneSucceeded = await copyEntriesWithApfsClone(
      input.projectPath,
      input.worktreePath,
      input.cloneable,
    )
    if (!cloneSucceeded) {
      logger.debug('APFS copy-on-write clone unavailable; falling back to git checkout-index', {
        projectPath: input.projectPath,
        worktreePath: input.worktreePath,
      })
    }
    input.options.signal?.throwIfAborted()
    const finalized = await finalizeFastCheckoutTree({
      projectPath: input.projectPath,
      worktreePath: input.worktreePath,
      cloneSucceeded,
      hasRemaining: input.hasRemaining,
      ...(input.options.signal ? { signal: input.options.signal } : {}),
    })
    if (finalized.code === 0) input.options.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
    return finalized
  } catch (error) {
    if (input.options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      await cleanupAbortedWorktree({
        projectPath: input.projectPath,
        worktreePath: input.worktreePath,
        branch: input.branch,
        createdBranch: true,
      })
      throw error
    }
    const resolvedWorktree = platformPath().resolve(input.projectPath, input.worktreePath)
    const fallback = await runGit(resolvedWorktree, ['reset', '--hard', 'HEAD'])
    if (fallback.code === 0) input.options.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
    return fallback
  }
}

/**
 * Accelerates brand-new worktree creation on macOS APFS by registering the worktree with
 * `--no-checkout`, copy-on-write cloning clean tracked top-level entries from `projectPath`,
 * and materializing only excluded or changed files via `git checkout-index -a`.
 * Returns `null` when the fast path does not apply so callers run standard `git worktree add`.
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
  const plan = await collectCloneableTopLevelEntries({
    projectPath: input.projectPath,
    targetCommit: input.targetCommit,
    ...(input.options.signal ? { signal: input.options.signal } : {}),
  })
  if (!plan) return null

  const addArgs = [
    ...input.checkoutWorkerArgs,
    'worktree',
    'add',
    '--no-checkout',
    '--no-track',
    '-b',
    input.branch,
    input.worktreePath,
    input.baseRef,
  ]
  const registered = await runWorktreeAddWithLazyPrune({
    projectPath: input.projectPath,
    worktreePath: input.worktreePath,
    branch: input.branch,
    createsBranch: true,
    existedBefore: false,
    args: addArgs,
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

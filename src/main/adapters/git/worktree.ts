import type {
  GitWorktreeCreatePayload,
  GitWorktreeInfo,
  GitWorktreeMutationResult,
  GitWorktreeRemovePayload,
} from '@shared/types/git'
import { availableCpuCount, osPlatform } from '../platform/platform-info'
import { isGitRepository, runGit } from './run-git'
import {
  buildWorktreeAddArgs,
  runWorktreeAddWithLazyPrune,
  verifyExistingBranchWithLazyPrune,
  worktreePathExists,
} from './worktree-add'
import { tryFastApfsWorktreeAdd } from './worktree-fast-checkout'
import {
  asWorktreeMutation,
  runWorktreeGit,
  throwIfGitAborted,
  type WorktreeCreateOptions,
} from './worktree-git'
import { createFailure, isSameFolder, removeFailure, worktreeFailure } from './worktree-failures'
import { listGitWorktrees } from './worktree-list'
import { lockSessionWorktree, withoutSessionLock } from './worktree-session-lock'
import {
  loadWorkspaceHandoff,
  type WorkspaceHandoffApi,
  WORKSPACE_HANDOFF_UNAVAILABLE,
  WORKTREE_CHECKS_UNAVAILABLE,
} from './workspace-handoff-module'

export { listGitWorktrees, parseWorktreeList } from './worktree-list'

/**
 * On macOS, APFS serializes metadata writes in the kernel; `checkout.workers=0` spawns one worker
 * per logical core and saturates the host on high-core Macs or concurrent worktree checkouts.
 */
const MACOS_DEFAULT_CHECKOUT_WORKERS_CAP = 6

export function defaultCheckoutWorkers(
  platform: NodeJS.Platform = osPlatform(),
  parallelism = availableCpuCount(),
) {
  return platform === 'darwin'
    ? String(Math.min(parallelism, MACOS_DEFAULT_CHECKOUT_WORKERS_CAP))
    : '0'
}

export async function resolveCheckoutWorkerArgs(projectPath: string, signal?: AbortSignal) {
  const configured = await runWorktreeGit(
    projectPath,
    ['config', '--get', 'checkout.workers'],
    signal,
  )
  throwIfGitAborted(signal, configured)
  if (configured.code === 0 && configured.stdout.trim().length > 0) return []
  return ['-c', `checkout.workers=${defaultCheckoutWorkers()}`]
}

/**
 * The handoff module, for a worktree added without its LFS bytes: undefined when the worktree
 * needs no LFS step, null when the module cannot be loaded (its loader logs why).
 */
function lfsStepOf(options: WorktreeCreateOptions) {
  return options.withoutLfsDownloads
    ? loadWorkspaceHandoff().catch(() => null)
    : Promise.resolve(undefined)
}

/** What the LFS step answers for a new worktree: null when it needs none or wrote the bytes. */
function lfsBytesOf(
  handoff: WorkspaceHandoffApi | undefined,
  created: Parameters<WorkspaceHandoffApi['giveNewWorktreeLfsBytes']>[0],
) {
  return handoff === undefined ? Promise.resolve(null) : handoff.giveNewWorktreeLfsBytes(created)
}

async function runWorktreeAddWithOptionalFastCheckout(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly baseRef: string
  readonly targetCommit: string
  readonly createsBranch: boolean
  readonly existedBefore: boolean
  readonly checkoutWorkerArgs: readonly string[]
  readonly options: WorktreeCreateOptions
  readonly pruneState: { pruned: boolean }
}) {
  const canFastCheckout =
    input.options.fastCheckout &&
    input.createsBranch &&
    !input.existedBefore &&
    !input.options.withoutLfsDownloads
  const fastResult = canFastCheckout ? await tryFastApfsWorktreeAdd(input) : null
  if (fastResult) return fastResult
  return runWorktreeAddWithLazyPrune({
    projectPath: input.projectPath,
    worktreePath: input.worktreePath,
    branch: input.branch,
    createsBranch: input.createsBranch,
    existedBefore: input.existedBefore,
    args: buildWorktreeAddArgs({
      createsBranch: input.createsBranch,
      branch: input.branch,
      worktreePath: input.worktreePath,
      baseRef: input.baseRef,
      checkoutWorkerArgs: input.checkoutWorkerArgs,
      options: input.options,
    }),
    options: input.options,
    pruneState: input.pruneState,
  })
}

async function createGitWorktreeUnlocked(
  projectPath: string,
  payload: GitWorktreeCreatePayload,
  options: WorktreeCreateOptions = {},
) {
  throwIfGitAborted(options.signal)
  if (!(await isGitRepository(projectPath))) {
    return worktreeFailure('not-git-repo', 'Selected folder is not a Git repository.')
  }
  const handoff = await lfsStepOf(options)
  if (handoff === null) return worktreeFailure('unknown', WORKSPACE_HANDOFF_UNAVAILABLE)
  throwIfGitAborted(options.signal)

  const baseRef = payload.baseRef.trim()
  const branch = payload.branch.trim()
  const worktreePath = payload.path.trim()
  if (!baseRef) return worktreeFailure('base-ref-not-found', 'A base ref is required.')
  if (!branch) return worktreeFailure('unknown', 'A worktree branch name is required.')
  if (!worktreePath) return worktreeFailure('unknown', 'A worktree path is required.')

  const [verifyBase, checkoutWorkerArgs, branchExists, existedBefore] = await Promise.all([
    runWorktreeGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`], options.signal),
    resolveCheckoutWorkerArgs(projectPath, options.signal),
    runWorktreeGit(
      projectPath,
      ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      options.signal,
    ),
    worktreePathExists(projectPath, worktreePath),
  ])
  throwIfGitAborted(options.signal, verifyBase)
  throwIfGitAborted(options.signal, branchExists)
  if (verifyBase.code !== 0) {
    return worktreeFailure('base-ref-not-found', `Base ref "${baseRef}" could not be resolved.`)
  }

  const pruneState = { pruned: false }
  if (branchExists.code === 0) {
    const existingProblem = await verifyExistingBranchWithLazyPrune(
      projectPath,
      branch,
      worktreePath,
      options,
      pruneState,
    )
    if (existingProblem) return existingProblem
  }

  const createsBranch = branchExists.code !== 0
  options.onBranch?.(createsBranch)
  const result = await runWorktreeAddWithOptionalFastCheckout({
    projectPath,
    worktreePath,
    branch,
    baseRef,
    targetCommit: verifyBase.stdout.trim(),
    createsBranch,
    existedBefore,
    checkoutWorkerArgs,
    options,
    pruneState,
  })
  if (result.code !== 0) {
    return createFailure({
      projectPath,
      worktreePath,
      branch,
      baseRef,
      createsBranch,
      failed: result,
    })
  }

  const withoutBytes = await lfsBytesOf(handoff, {
    projectPath,
    worktreePath,
    branch,
    createdBranch: createsBranch,
  })
  if (withoutBytes) return withoutBytes
  await lockSessionWorktree(projectPath, worktreePath)
  const value: GitWorktreeMutationResult = {
    ok: true,
    message: `Created worktree on ${branch}.`,
    path: worktreePath,
  }
  return value
}

export function createGitWorktree(
  projectPath: string,
  payload: GitWorktreeCreatePayload,
  options: WorktreeCreateOptions = {},
) {
  return asWorktreeMutation([projectPath], () =>
    createGitWorktreeUnlocked(projectPath, payload, options),
  )
}

function loadWorktreeChecks() {
  return loadWorkspaceHandoff().catch(() => null)
}

function uncheckedRefusal() {
  return worktreeFailure('dirty-worktree', WORKTREE_CHECKS_UNAVAILABLE)
}

async function removalCheck(worktreePath: string, payload: GitWorktreeRemovePayload) {
  if (payload.force && !payload.lockOnly) return { refusal: null, force: ['--force', '--force'] }
  const checks = await loadWorktreeChecks()
  if (checks === null) return { refusal: uncheckedRefusal(), force: [] }
  return checks.checkWorktreeRemoval(worktreePath, payload)
}

async function removeGitWorktreeUnlocked(projectPath: string, payload: GitWorktreeRemovePayload) {
  if (!(await isGitRepository(projectPath))) {
    return worktreeFailure('not-git-repo', 'Selected folder is not a Git repository.')
  }

  const worktreePath = payload.path.trim()
  if (!worktreePath) return worktreeFailure('not-found', 'A worktree path is required.')

  const checked = await removalCheck(worktreePath, payload)
  if (checked.refusal) return checked.refusal
  const args = ['worktree', 'remove', worktreePath, ...checked.force]

  const result = await withoutSessionLock(projectPath, worktreePath, () =>
    runGit(projectPath, args),
  )
  if (result.code !== 0) {
    return removeFailure({
      projectPath,
      worktreePath,
      forced: checked.force.length > 0,
      failed: result,
    })
  }

  const value: GitWorktreeMutationResult = {
    ok: true,
    message: 'Worktree removed.',
    path: worktreePath,
  }
  return value
}

export function removeGitWorktree(projectPath: string, payload: GitWorktreeRemovePayload) {
  const worktreePath = payload.path.trim()
  const mutationPaths = worktreePath ? [projectPath, worktreePath] : [projectPath]
  return asWorktreeMutation(mutationPaths, () => removeGitWorktreeUnlocked(projectPath, payload))
}

export async function validateGitWorktreeRemoval(
  projectPath: string,
  payload: GitWorktreeRemovePayload,
) {
  if (!(await isGitRepository(projectPath))) {
    return worktreeFailure('not-git-repo', 'Selected folder is not a Git repository.')
  }
  const worktreePath = payload.path.trim()
  if (!worktreePath) return worktreeFailure('not-found', 'A worktree path is required.')
  const listed = await listGitWorktrees(projectPath)
  let registered: GitWorktreeInfo | undefined
  for (const worktree of listed.worktrees) {
    if (await isSameFolder(worktree.path, worktreePath)) {
      registered = worktree
      break
    }
  }
  if (!registered) return worktreeFailure('not-found', 'Worktree not found.')
  if (registered.locked && !payload.force) {
    return worktreeFailure('unknown', 'Worktree is locked. Unlock it before removing it.')
  }
  if (payload.force && !payload.lockOnly) {
    const result: GitWorktreeMutationResult = {
      ok: true,
      message: 'Worktree can be force-removed.',
      path: worktreePath,
    }
    return result
  }
  const checks = await loadWorktreeChecks()
  const kept = checks === null ? uncheckedRefusal() : await checks.keptWorkRefusal(worktreePath)
  const result: GitWorktreeMutationResult = kept ?? {
    ok: true,
    message: 'Worktree can be removed.',
    path: worktreePath,
  }
  return result
}

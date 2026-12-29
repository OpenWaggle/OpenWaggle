import type {
  GitWorktreeCreatePayload,
  GitWorktreeInfo,
  GitWorktreeMutationResult,
  GitWorktreeRemovePayload,
} from '@shared/types/git'
import { availableCpuCount, osPlatform } from '../platform/platform-info'
import { isGitRepository, runGit } from './run-git'
import { WITHOUT_LFS_DOWNLOADS } from './workspace-handoff-lfs-downloads'
import {
  asWorktreeMutation,
  checkedOutElsewhere,
  runWorktreeGit,
  throwIfGitAborted,
  type WorktreeCreateOptions,
} from './worktree-git'
import { createFailure, isSameFolder, removeFailure, worktreeFailure } from './worktree-failures'
import { listGitWorktrees } from './worktree-list'
import {
  lockSessionWorktree,
  releaseLocksOfMissingWorktrees,
  withoutSessionLock,
} from './worktree-session-lock'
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

async function resolveCheckoutWorkerArgs(projectPath: string, signal?: AbortSignal) {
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

async function createGitWorktreeUnlocked(
  projectPath: string,
  payload: GitWorktreeCreatePayload,
  options: WorktreeCreateOptions = {},
) {
  throwIfGitAborted(options.signal)
  if (!(await isGitRepository(projectPath))) {
    return worktreeFailure('not-git-repo', 'Selected folder is not a Git repository.')
  }
  /*
   * A handoff's worktree is added without its LFS bytes, which the handoff module then writes.
   * The module is loaded before Git writes anything (a prune, the add), so a damaged install that
   * cannot load it refuses the creation and leaves no worktree of pointer files.
   */
  const handoff = await lfsStepOf(options)
  if (handoff === null) return worktreeFailure('unknown', WORKSPACE_HANDOFF_UNAVAILABLE)
  throwIfGitAborted(options.signal)

  const baseRef = payload.baseRef.trim()
  const branch = payload.branch.trim()
  const worktreePath = payload.path.trim()
  if (!baseRef) return worktreeFailure('base-ref-not-found', 'A base ref is required.')
  if (!branch) return worktreeFailure('unknown', 'A worktree branch name is required.')
  if (!worktreePath) return worktreeFailure('unknown', 'A worktree path is required.')

  const [verifyBase, checkoutWorkerArgs] = await Promise.all([
    runWorktreeGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`], options.signal),
    resolveCheckoutWorkerArgs(projectPath, options.signal),
  ])
  throwIfGitAborted(options.signal, verifyBase)
  if (verifyBase.code !== 0) {
    return worktreeFailure('base-ref-not-found', `Base ref "${baseRef}" could not be resolved.`)
  }

  // Clear stale registrations (e.g. a worktree directory deleted out-of-band)
  // so re-creating at the same path doesn't fail with "already registered". Prune skips a locked
  // registration, so OpenWaggle's lock comes off those whose folder is gone first.
  await releaseLocksOfMissingWorktrees(projectPath)
  const prune = await runWorktreeGit(projectPath, ['worktree', 'prune'], options.signal)
  throwIfGitAborted(options.signal, prune)

  /*
   * Pruning clears the stale registration but NOT the branch. A session whose
   * worktree directory was deleted out-of-band (rm -rf, a wiped disk, a checkout
   * from another machine) still owns its `ow/session-*` branch, and `worktree add -b`
   * fails with "a branch named ... already exists" — which left that session
   * permanently unable to run.
   *
   * Attach to the surviving branch rather than deleting and recreating it: it may
   * carry commits the agent already made, and discarding those to obtain a clean
   * slate would be silent data loss.
   */
  const branchExists = await runWorktreeGit(
    projectPath,
    ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
    options.signal,
  )
  throwIfGitAborted(options.signal, branchExists)

  /*
   * Attaching is only safe when nothing else holds the branch. `git worktree add <path>
   * <branch>` refuses when the branch is checked out in another worktree, but it reports that
   * with a message that classified as `unknown` - and if the other worktree had since been
   * removed while its branch survived, the add would *succeed* and silently hand this session
   * the other session's commits. Check explicitly and fail with a code that says what happened.
   */
  if (branchExists.code === 0) {
    const existingProblem = await verifyExistingBranchForWorktree(
      projectPath,
      branch,
      worktreePath,
      options,
    )
    if (existingProblem) return existingProblem
  }

  /*
   * `--no-track`: started from a remote-tracking ref such as `origin/main`, Git's default
   * branch.autoSetupMerge makes the new branch track that base. push.default=simple then refuses
   * the push (the names differ) and push.default=upstream sends it to main. The branch gets its
   * own upstream, `<remote>/<branch>`, from its first push instead (issue #353).
   */
  options.onBranch?.(branchExists.code !== 0)
  const addArgs =
    branchExists.code === 0
      ? ['worktree', 'add', worktreePath, branch]
      : ['worktree', 'add', '--no-track', '-b', branch, worktreePath, baseRef]

  const result = await runWorktreeGit(
    projectPath,
    [
      ...(options.withoutLfsDownloads ? WITHOUT_LFS_DOWNLOADS : []),
      ...checkoutWorkerArgs,
      ...addArgs,
    ],
    options.signal,
  )
  throwIfGitAborted(options.signal, result)
  if (result.code !== 0) {
    return createFailure({
      projectPath,
      worktreePath,
      branch,
      baseRef,
      createsBranch: branchExists.code !== 0,
      failed: result,
    })
  }

  // Git wrote the files kept with LFS as their pointers, so that nothing was downloaded.
  const withoutBytes = await lfsBytesOf(handoff, {
    projectPath,
    worktreePath,
    branch,
    createdBranch: branchExists.code !== 0,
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
  // A `post-checkout` hook or an LFS filter that waits must not hold the lock forever.
  return asWorktreeMutation([projectPath], () =>
    createGitWorktreeUnlocked(projectPath, payload, options),
  )
}

/**
 * The worktree checks of the handoff module, or null when it cannot be loaded (a damaged install;
 * its loader logs why). A removal then keeps the worktree, as one whose submodules cannot be read.
 */
function loadWorktreeChecks() {
  return loadWorkspaceHandoff().catch(() => null)
}

function uncheckedRefusal() {
  return worktreeFailure('dirty-worktree', WORKTREE_CHECKS_UNAVAILABLE)
}

async function removalCheck(worktreePath: string, payload: GitWorktreeRemovePayload) {
  // An explicit force reads nothing, so it needs no check, as with unreadable submodules.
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
  // Otherwise rely on git's native refusal for dirty worktrees; only force on explicit request.
  const args = ['worktree', 'remove', worktreePath, ...checked.force]

  // The checks above are OpenWaggle's, so its own lock comes off for Git's removal.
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
  // A lock-only force still keeps uncommitted work: it is checked here, before and after cleanup.
  const checks = await loadWorktreeChecks()
  const kept = checks === null ? uncheckedRefusal() : await checks.keptWorkRefusal(worktreePath)
  const result: GitWorktreeMutationResult = kept ?? {
    ok: true,
    message: 'Worktree can be removed.',
    path: worktreePath,
  }
  return result
}

import type {
  GitWorktreeCreatePayload,
  GitWorktreeInfo,
  GitWorktreeListResult,
  GitWorktreeMutationResult,
  GitWorktreeRemovePayload,
} from '@shared/types/git'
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
import {
  loadWorkspaceHandoff,
  type WorkspaceHandoffApi,
  WORKSPACE_HANDOFF_UNAVAILABLE,
  WORKTREE_CHECKS_UNAVAILABLE,
} from './workspace-handoff-module'

/**
 * Parse `git worktree list --porcelain -z` output into structured worktree info.
 * Records are separated by an empty line; fields are NUL-separated.
 */
export function parseWorktreeList(stdout: string) {
  const worktrees: GitWorktreeInfo[] = []
  const records = stdout.split('\0\0').filter((record) => record.replace(/\0/g, '').trim())

  let isFirst = true
  for (const record of records) {
    const fields = record.split('\0').filter(Boolean)
    let path = ''
    let head = ''
    let branch: string | null = null
    let detached = false
    let locked = false
    for (const field of fields) {
      if (field.startsWith('worktree ')) {
        path = field.slice('worktree '.length)
        continue
      }
      if (field.startsWith('HEAD ')) {
        head = field.slice('HEAD '.length)
        continue
      }
      if (field.startsWith('branch ')) {
        branch = field.slice('branch '.length).replace(/^refs\/heads\//, '')
        continue
      }
      if (field === 'detached') detached = true
      if (field === 'locked' || field.startsWith('locked ')) locked = true
    }
    if (!path) continue
    worktrees.push({
      path,
      head,
      branch: detached ? null : branch,
      isMain: isFirst,
      ...(locked ? { locked: true } : {}),
    })
    isFirst = false
  }

  return worktrees
}

export async function listGitWorktrees(projectPath: string) {
  if (!(await isGitRepository(projectPath))) {
    const value: GitWorktreeListResult = { worktrees: [] }
    return value
  }
  const result = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (result.code !== 0) {
    const value: GitWorktreeListResult = { worktrees: [] }
    return value
  }
  const value: GitWorktreeListResult = { worktrees: parseWorktreeList(result.stdout) }
  return value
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

  const verifyBase = await runWorktreeGit(
    projectPath,
    ['rev-parse', '--verify', `${baseRef}^{commit}`],
    options.signal,
  )
  throwIfGitAborted(options.signal, verifyBase)
  if (verifyBase.code !== 0) {
    return worktreeFailure('base-ref-not-found', `Base ref "${baseRef}" could not be resolved.`)
  }

  // Clear stale registrations (e.g. a worktree directory deleted out-of-band)
  // so re-creating at the same path doesn't fail with "already registered".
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
    const elsewhere = await checkedOutElsewhere(projectPath, branch, worktreePath, options.signal)
    if (elsewhere) return elsewhere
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
    [...(options.withoutLfsDownloads ? WITHOUT_LFS_DOWNLOADS : []), ...addArgs],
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

  const result = await runGit(projectPath, args)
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

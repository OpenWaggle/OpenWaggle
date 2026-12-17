import { realPathOf } from './platform-files'
import { platformPath } from '../../platform/platform-services'
import type { GitWorktreeMutationFailure } from '@shared/types/git'
import { runGit } from './run-git'
import { changeOnlyInsideSubmodule, porcelainV2Entries } from './status-v2-entries'
import { failureCode, withFileSystem } from '../../platform/platform-file-errors'

export function worktreeFailure(code: GitWorktreeMutationFailure['code'], message: string) {
  const failure: GitWorktreeMutationFailure = { ok: false, code, message }
  return failure
}

/*
 * Why Git refused to add or remove a worktree is read from the repository and the disk, after the
 * refusal, and not from what Git printed: Git prints in the person's language ("existiert
 * bereits", "ist kein Arbeitsverzeichnis"), and the same state gave another code there. What Git
 * printed is still the message.
 */

/** How Git ends when it stops itself with "fatal:", in any language. */
const GIT_FATAL_EXIT_CODE = 128
const WORKTREE_FIELD = 'worktree '

/** Whether two paths name the same folder, through any symbolic link. */
export async function isSameFolder(left: string, right: string) {
  if (left === right) return true
  try {
    return (await realPathOf(left)) === (await realPathOf(right))
  } catch {
    return false
  }
}

/** Whether the repository lists `worktreePath` as one of its worktrees; null when it cannot say. */
async function isRegisteredWorktree(projectPath: string, worktreePath: string) {
  const listed = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) return null
  const absolute = platformPath().resolve(projectPath, worktreePath)
  for (const field of listed.stdout.split('\0')) {
    if (!field.startsWith(WORKTREE_FIELD)) continue
    if (await isSameFolder(field.slice(WORKTREE_FIELD.length), absolute)) return true
  }
  return false
}

/**
 * The nearest folder above `folder` that is there, when it is a file instead: Git cannot make
 * the worktree's folder inside it. Null when that nearest one is a folder.
 */
async function fileOnTheWay(folder: string) {
  for (
    let above = platformPath().dirname(folder);
    above !== platformPath().dirname(above);
    above = platformPath().dirname(above)
  ) {
    // Through a symbolic link, as Git makes the folders; ENOENT or ENOTDIR: look further up.
    const found = await withFileSystem((fs) => fs.stat(above)).catch(() => null)
    if (found) return found.type === 'Directory' ? null : above
  }
  return null
}

/** Whether something is at `folder` that a new worktree cannot take: a file, or a folder in use. */
async function isTaken(folder: string) {
  try {
    return (await withFileSystem((fs) => fs.readDirectory(folder))).length > 0
  } catch (error) {
    // Not a folder: taken when something else is there, free when nothing is.
    return failureCode(error) === 'ENOTDIR'
  }
}

async function resolves(projectPath: string, ref: string) {
  const resolved = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', ref])
  return resolved.code === 0
}

/** Why `git worktree add` failed. `createsBranch`: it was asked to make the branch (`-b`). */
export async function createFailure(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  readonly baseRef: string
  readonly createsBranch: boolean
  readonly failed: { readonly code: number; readonly stderr: string }
}) {
  const said = input.failed.stderr.trim()
  if (!(await resolves(input.projectPath, `${input.baseRef}^{commit}`))) {
    return worktreeFailure('base-ref-not-found', said || 'Base ref not found.')
  }
  const absolute = platformPath().resolve(input.projectPath, input.worktreePath)
  const blocker = await fileOnTheWay(absolute)
  if (blocker !== null) {
    return worktreeFailure(
      'worktree-path-blocked',
      `${blocker} is a file, where the worktree needs a folder.`,
    )
  }
  const registered = await isRegisteredWorktree(input.projectPath, input.worktreePath)
  if (registered === true || (await isTaken(absolute))) {
    return worktreeFailure('worktree-exists', said || 'Worktree path already exists.')
  }
  /*
   * Git makes the branch with a command of its own before it does anything else, and ends with
   * that command's failure when the branch is there. When it stops itself later (a file it
   * cannot write, a filter that fails) the branch it made is there too, so the branch alone does
   * not tell the two apart; how Git ended does.
   */
  const branchWasThere =
    input.createsBranch &&
    input.failed.code !== GIT_FATAL_EXIT_CODE &&
    (await resolves(input.projectPath, `refs/heads/${input.branch}`))
  if (branchWasThere) {
    return worktreeFailure('branch-exists', said || 'Worktree branch already exists.')
  }
  return worktreeFailure('unknown', said || 'Failed to create worktree.')
}

/** Why `git worktree remove` failed. `forced`: Git was told not to look at what the worktree holds. */
export async function removeFailure(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly forced: boolean
  readonly failed: { readonly stderr: string }
}) {
  const said = input.failed.stderr.trim()
  if ((await isRegisteredWorktree(input.projectPath, input.worktreePath)) === false) {
    return worktreeFailure('not-found', said || 'Worktree not found.')
  }
  const dirty = input.forced ? null : await uncommittedWorkRefusal(input.worktreePath)
  if (dirty?.code === 'dirty-worktree') {
    return worktreeFailure('dirty-worktree', said || dirty.message)
  }
  return worktreeFailure('unknown', said || 'Failed to remove worktree.')
}

/** Why a worktree is kept for uncommitted work in one of its submodules. */
export function submoduleUncommittedRefusal(name: string) {
  return worktreeFailure(
    'dirty-worktree',
    `Submodule ${name} has uncommitted changes. Commit and push them, or force-remove to discard them.`,
  )
}

/**
 * The refusal for what a status reports: the worktree's own changes when it has any, otherwise
 * the first submodule that holds work, named, so the sentence says where the work is.
 */
function statusRefusal(entries: readonly string[]) {
  const submodules = entries.map(changeOnlyInsideSubmodule)
  const first = submodules[0]
  if (first == null || submodules.some((submodule) => submodule === null)) {
    return worktreeFailure(
      'dirty-worktree',
      'Worktree has uncommitted changes. Commit, push, or force-remove to discard them.',
    )
  }
  return submoduleUncommittedRefusal(first)
}

/** Why a worktree with uncommitted work, or whose work Git cannot report, must be kept. */
export async function uncommittedWorkRefusal(worktreePath: string) {
  // Pinned as `git worktree remove` pins it: diff.ignoreSubmodules must not hide a submodule's work.
  const status = await runGit(worktreePath, [
    ...['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignore-submodules=none'],
  ])
  if (status.code !== 0) {
    return worktreeFailure('unknown', status.stderr || 'Worktree check failed.')
  }
  const entries = porcelainV2Entries(status.stdout)
  if (entries.length === 0) return null
  return statusRefusal(entries)
}

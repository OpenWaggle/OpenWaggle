import { readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { GitWorktreeMutationFailure } from '@shared/types/git'
import { runGit } from './run-git'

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
async function isSameFolder(left: string, right: string) {
  if (left === right) return true
  try {
    return (await realpath(left)) === (await realpath(right))
  } catch {
    return false
  }
}

/** Whether the repository lists `worktreePath` as one of its worktrees; null when it cannot say. */
async function isRegisteredWorktree(projectPath: string, worktreePath: string) {
  const listed = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) return null
  const absolute = path.resolve(projectPath, worktreePath)
  for (const field of listed.stdout.split('\0')) {
    if (!field.startsWith(WORKTREE_FIELD)) continue
    if (await isSameFolder(field.slice(WORKTREE_FIELD.length), absolute)) return true
  }
  return false
}

/** Whether something is at `folder` that a new worktree cannot take: a file, or a folder in use. */
async function isTaken(folder: string) {
  try {
    return (await readdir(folder)).length > 0
  } catch (error) {
    // Not a folder: taken when something else is there, free when nothing is.
    return error instanceof Error && 'code' in error && error.code === 'ENOTDIR'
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
  const absolute = path.resolve(input.projectPath, input.worktreePath)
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

/** The fields of a porcelain v2 changed entry before its path. */
const CHANGED_ENTRY_FIELDS = 8

/**
 * The submodule a porcelain v2 status entry names when its only change is inside that submodule:
 * modified or untracked files there, with nothing staged and the commit the project records
 * unchanged. Null for any change of the worktree's own, a moved submodule included.
 */
function changeOnlyInsideSubmodule(entry: string) {
  if (!entry.startsWith('1 ')) return null
  const fields = entry.split(' ')
  const [, state, submodule] = fields
  if (state !== '.M' || submodule?.[0] !== 'S' || submodule[1] !== '.') return null
  return fields.slice(CHANGED_ENTRY_FIELDS).join(' ')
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
  const entries = status.stdout.split('\0').filter((entry) => entry !== '')
  if (entries.length === 0) return null
  return statusRefusal(entries)
}

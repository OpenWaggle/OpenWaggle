import { realpath } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { type GitExecResult, runGit } from './run-git'

const COMMON_AND_GIT_DIR = ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir']

function assertGitRan(result: GitExecResult) {
  if (result.executionFailed || result.timedOut || result.aborted) {
    throw new Error('Git could not run to find which project owns these Project Actions.')
  }
}

/** The first `git worktree list` record is the main checkout, or the bare repository itself. */
function parseMainWorktree(stdout: string) {
  const fields = (stdout.split('\0\0')[0] ?? '').split('\0').filter(Boolean)
  const entry = fields.find((field) => field.startsWith('worktree '))
  return {
    path: entry ? entry.slice('worktree '.length) : null,
    bare: fields.includes('bare'),
  }
}

/**
 * The folder whose Project actions, Workspace setup and Workspace cleanup a project folder uses
 * (ADR 0073).
 *
 * A Git repository's main checkout and every worktree of it are one project, so a folder inside a
 * LINKED worktree maps to the main checkout plus the same relative subpath: a worktree root maps
 * to the main checkout root, and a subfolder of a worktree to the same subfolder of the main
 * checkout. Every other folder is its own project and keeps its real path: the main checkout, a
 * subfolder of the main checkout (a package opened on its own), a folder outside Git, and a
 * worktree of a bare repository, which has no main checkout.
 *
 * This is not `projectSettingsKey` (ADR 0048): that key collapses a subfolder to the repository
 * root, which would give a monorepo package the repository root's actions.
 */
export async function resolveOwningProjectPath(projectPath: string) {
  const folder = await realpath(projectPath)
  const dirs = await runGit(folder, COMMON_AND_GIT_DIR)
  // Git that did not run (spawn failure, timeout) says nothing about ownership; falling back to
  // the folder would read and save a worktree's own copy, so fail the read instead.
  assertGitRan(dirs)
  if (dirs.code !== 0) return folder
  const [commonDir = '', gitDir = ''] = dirs.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  // A linked worktree has a git dir of its own under the common one; a main checkout does not.
  if (!commonDir || !gitDir || commonDir === gitDir) return folder
  const [topLevel, list] = await Promise.all([
    runGit(folder, ['rev-parse', '--show-toplevel']),
    runGit(folder, ['worktree', 'list', '--porcelain', '-z']),
  ])
  assertGitRan(topLevel)
  assertGitRan(list)
  if (topLevel.code !== 0 || list.code !== 0) return folder
  const main = parseMainWorktree(list.stdout)
  if (!main.path || main.bare) return folder
  try {
    const [mainCheckout, worktreeRoot] = await Promise.all([
      realpath(main.path),
      realpath(topLevel.stdout.replace(/\r?\n$/, '')),
    ])
    const mapped = resolve(mainCheckout, relative(worktreeRoot, folder))
    // A symlinked subfolder must key the same project as the folder opened directly.
    return await realpath(mapped).catch(() => mapped)
  } catch {
    // A main checkout that is gone leaves nothing to map to.
    return folder
  }
}

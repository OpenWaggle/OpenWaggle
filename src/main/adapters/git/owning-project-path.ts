import { lstat, realpath } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { isEnoent } from '@shared/utils/node-error'
import { type GitExecResult, runGit } from './run-git'

const COMMON_AND_GIT_DIR = ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir']

/** Local plumbing only; a wedged Git (an index lock, fsmonitor) must not hang every read. */
const GIT_TIMEOUT_MS = 10_000
const GIT_OPTIONS = { timeoutMs: GIT_TIMEOUT_MS }

/** Whether `folder` or a parent has a `.git` entry, which Git needs to call it a checkout. */
async function insideGitCheckout(folder: string): Promise<boolean> {
  try {
    await lstat(join(folder, '.git'))
    return true
  } catch (error) {
    if (!isEnoent(error)) throw error
  }
  const parent = dirname(folder)
  return parent === folder ? false : insideGitCheckout(parent)
}

/**
 * Git that did not run says nothing about ownership. Inside a checkout that could be a linked
 * worktree, falling back to the folder would read and save its own branch copy, so the read
 * fails instead. Outside any checkout (Git not installed, a plain folder) the folder is its own.
 */
function assertRan(result: GitExecResult) {
  if (result.executionFailed || result.timedOut || result.aborted) {
    throw new Error('Git could not run to find which project owns these Project Actions.')
  }
}

async function gitRan(result: GitExecResult, folder: string) {
  if (
    result.timedOut ||
    result.aborted ||
    (result.executionFailed && (await insideGitCheckout(folder)))
  ) {
    throw new Error('Git could not run to find which project owns these Project Actions.')
  }
  return !result.executionFailed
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
  const dirs = await runGit(folder, COMMON_AND_GIT_DIR, GIT_OPTIONS)
  if (!(await gitRan(dirs, folder)) || dirs.code !== 0) return folder
  const [commonDir = '', gitDir = ''] = dirs.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  // A linked worktree has a git dir of its own under the common one; a main checkout does not.
  if (!commonDir || !gitDir || commonDir === gitDir) return folder
  const [topLevel, list] = await Promise.all([
    runGit(folder, ['rev-parse', '--show-toplevel'], GIT_OPTIONS),
    runGit(folder, ['worktree', 'list', '--porcelain', '-z'], GIT_OPTIONS),
  ])
  // Git already ran in this folder, so a failure now is never "Git is missing".
  assertRan(topLevel)
  assertRan(list)
  if (topLevel.code !== 0 || list.code !== 0) return folder
  const main = parseMainWorktree(list.stdout)
  if (!main.path || main.bare) return folder
  return mapIntoMainCheckout(folder, main.path, topLevel.stdout.replace(/\r?\n$/, ''))
}

/** The same subpath of the main checkout, or the folder when the main checkout is gone. */
async function mapIntoMainCheckout(folder: string, mainPath: string, worktreeTop: string) {
  try {
    const [mainCheckout, worktreeRoot] = await Promise.all([
      realpath(mainPath),
      realpath(worktreeTop),
    ])
    const mapped = resolve(mainCheckout, relative(worktreeRoot, folder))
    // A symlinked subfolder must key the same project as the folder opened directly.
    return await realpath(mapped).catch(() => mapped)
  } catch {
    // A main checkout that is gone leaves nothing to map to.
    return folder
  }
}

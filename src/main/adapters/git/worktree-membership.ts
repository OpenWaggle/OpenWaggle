import { platformPath } from '../../platform/platform-services'
import { realPathOf } from './platform-files'
import { runGit } from './run-git'
import { isSessionLockReason } from './worktree-session-lock'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'

const COMMON_DIR = ['rev-parse', '--path-format=absolute', '--git-common-dir']

/** Whether a lock other than OpenWaggle's own Session lock is on the worktree. */
async function lockExists(gitDir: string) {
  try {
    const file = platformPath().join(gitDir, 'locked')
    const reason = await withFileSystem((fs) => fs.readFileString(file, 'utf8'))
    return !isSessionLockReason(reason)
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

/**
 * The `.git` file this worktree's git dir was made for, as `<gitDir>/gitdir` records it. Git 2.48
 * and later write it relative to the git dir when `worktree.useRelativePaths` is set.
 */
async function registeredDotGit(gitDir: string) {
  try {
    const file = platformPath().join(gitDir, 'gitdir')
    const recorded = (await withFileSystem((fs) => fs.readFileString(file, 'utf8'))).trim()
    const target = platformPath().resolve(gitDir, recorded)
    return recorded ? await realPathOf(target) : null
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/**
 * Whether `candidatePath` is a finished linked worktree of the repository at `projectPath`.
 *
 * - It shares the repository's common git dir, as the agent birth path checks (`isWorktreeOf`).
 * - It has a git dir of its own, so a plain folder inside the main checkout is not one.
 * - It is the top of its worktree, so a folder inside another worktree is not one.
 * - Its git dir was registered for this folder's `.git`, so a `cp -R` copy of another live
 *   worktree, which would share that worktree's HEAD and index, is not one.
 * - That git dir has no `locked` file: `git worktree add` writes one ("initializing") before it
 *   checks files out and removes it after, so a half-written checkout is `locked`. OpenWaggle's
 *   own Session lock, which a finished birth puts on, does not count.
 */
export async function inspectLinkedWorktree(projectPath: string, candidatePath: string) {
  const [candidate, primary] = await Promise.all([
    runGit(candidatePath, [...COMMON_DIR, '--git-dir', '--show-toplevel']),
    runGit(projectPath, COMMON_DIR),
  ])
  if (candidate.code !== 0 || primary.code !== 0) return 'not-a-worktree' as const
  const [commonDir = '', gitDir = '', topLevel = ''] = candidate.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  const primaryCommonDir = primary.stdout.trim()
  if (
    !commonDir ||
    commonDir !== primaryCommonDir ||
    !gitDir ||
    gitDir === commonDir ||
    !topLevel
  ) {
    return 'not-a-worktree' as const
  }
  const [folder, top] = await Promise.all([realPathOf(candidatePath), realPathOf(topLevel)])
  if (top !== folder) return 'not-a-worktree' as const
  const registered = await registeredDotGit(gitDir)
  if (registered !== platformPath().join(folder, '.git')) return 'not-a-worktree' as const
  return (await lockExists(gitDir)) ? ('locked' as const) : ('linked' as const)
}

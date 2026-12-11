import path from 'node:path'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import {
  checkoutGitDir,
  checkoutRoot,
  indexedSubmodulePaths,
  inspectSubmoduleCheckout,
  submoduleFolder,
} from './workspace-handoff-submodule-state'

/*
 * The submodules checked out in a worktree, at every depth. A nested submodule's repository
 * lives under the repository of the submodule it is in (`<worktree Git dir>/modules/A/modules/N`),
 * so removing the worktree deletes it too, with its stash, its branches and its reflog.
 */

/**
 * Submodules read at once in one checkout. Reading one runs up to three Git processes, and the
 * Settings > Worktrees list reads several worktrees, so a repository with many submodules must
 * not start a process for every one of them at once.
 */
const SUBMODULE_READ_CONCURRENCY = 4

/** Deeper than this the walk stops, and the worktree is treated as one it could not read. */
const MAX_SUBMODULE_DEPTH = 16

/** Whether `inner` is a folder below `outer`. */
function isBelow(inner: string, outer: string) {
  const relative = path.relative(outer, inner)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

interface WalkLevel {
  /** The top folder of the checkout whose submodules are read. */
  readonly checkout: string
  /** The submodules' paths in its index. */
  readonly paths: readonly string[]
  /** What goes with the worktree: its folder and its own Git directory. */
  readonly removed: readonly string[]
  /** The checkout's path from the worktree's top, ending in `/`, or empty for the worktree. */
  readonly prefix: string
  readonly depth: number
}

/** A submodule and those below it, the deepest first, so the innermost one is named. */
async function submoduleAndBelow(level: WalkLevel, submodulePath: string) {
  const folder = submoduleFolder(level.checkout, submodulePath)
  const checkout = await inspectSubmoduleCheckout(folder)
  if (checkout === null) return []
  const name = path.posix.normalize(`${level.prefix}${submodulePath}`)
  const submodule = {
    path: name,
    folder,
    checkout,
    // Its repository is deleted with the worktree unless it is kept somewhere else.
    ownsRepository: level.removed.some((outer) => isBelow(checkout.gitDir, outer)),
  }
  // A checkout whose index cannot be read throws: what it holds would go unchecked.
  const nested = await indexedSubmodulePaths(folder, { required: true })
  if (nested.length === 0) return [submodule]
  if (level.depth >= MAX_SUBMODULE_DEPTH) {
    throw new Error(`Submodule ${name} has submodules nested deeper than can be checked.`)
  }
  const below = await submodulesAt({
    ...level,
    checkout: folder,
    paths: nested,
    prefix: `${name}/`,
    depth: level.depth + 1,
  })
  return [...below, submodule]
}

async function submodulesAt(level: WalkLevel): Promise<CheckedOutSubmodule[]> {
  const found = await mapWithConcurrency(level.paths, SUBMODULE_READ_CONCURRENCY, (submodulePath) =>
    submoduleAndBelow(level, submodulePath),
  )
  return found.flat()
}

export interface CheckedOutSubmodule {
  /** Its path from the worktree's top, through the submodules it is in. */
  readonly path: string
  readonly folder: string
  readonly checkout: { readonly dirty: boolean }
  /** Whether its repository goes with the worktree. */
  readonly ownsRepository: boolean
}

/**
 * The submodules checked out in a worktree at every depth, the deepest first. `readable` is false
 * when some checkout could not be read: its work cannot be vouched for, so removal does not force
 * Git, which then refuses a worktree with a submodule. A worktree whose index lists none answers
 * none, and Git decides on its own.
 */
export async function checkedOutSubmodules(worktreePath: string) {
  try {
    const paths = await indexedSubmodulePaths(worktreePath)
    if (paths.length === 0) return { submodules: [], readable: true }
    const [root, gitDir] = await Promise.all([
      checkoutRoot(worktreePath),
      checkoutGitDir(worktreePath),
    ])
    const submodules = await submodulesAt({
      checkout: root,
      paths,
      removed: [root, gitDir],
      prefix: '',
      depth: 1,
    })
    return { submodules, readable: true }
  } catch {
    return { submodules: [], readable: false }
  }
}

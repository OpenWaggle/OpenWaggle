import { platformPath, platformPathFor } from '../../platform/platform-services'
import type { GitWorktreeRemovePayload } from '@shared/types/git'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import {
  checkoutGitDir,
  checkoutRoot,
  inspectSubmoduleCheckout,
  type ModulesRoot,
  repositoriesNotCheckedOut,
  submoduleFolder,
} from './workspace-handoff-submodule-state'
import { uncommittedWorkRefusal, worktreeFailure } from './worktree-failures'
import {
  type CheckedOutSubmodule,
  checkedOutSubmoduleRefusal,
  folderHoldsSomething,
  folderRepositoryRefusal,
  heldFolderRefusal,
  readSubmoduleIndex,
  UNREADABLE_FOLDERS,
} from './worktree-submodule-checks'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * The submodules checked out in a worktree, at every depth, and the submodule repositories that go
 * with it and none of them uses. A nested submodule's repository lives under the repository of the
 * submodule it is in (`<worktree Git dir>/modules/A/modules/N`, or `A/.git/modules/N` for a
 * submodule whose repository is inside its folder), so removing the worktree deletes it too, with
 * its stash, its branches and its reflog, checked out or not.
 */

/**
 * Submodules read at once in a worktree, at every depth together. Reading one runs up to three Git
 * processes, and the Settings > Worktrees list reads several worktrees, so a repository with many
 * submodules must not start a process for every one of them at once.
 */
const SUBMODULE_READ_CONCURRENCY = 4

/** Deeper than this the walk stops, and the worktree is treated as one it could not read. */
const MAX_SUBMODULE_DEPTH = 16

/** Whether `inner` is a folder below `outer`. */
function isBelow(inner: string, outer: string) {
  const relative = platformPath().relative(outer, inner)
  return relative !== '' && !relative.startsWith('..') && !platformPath().isAbsolute(relative)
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

/**
 * A submodule, when it is checked out, and the level of the submodules in its own index, if any;
 * or the name of one with no checkout Git can read whose folder holds something (`held`). A
 * checkout whose index cannot be read throws: what it holds would go unchecked.
 */
async function readSubmodule(level: WalkLevel, submodulePath: string) {
  const folder = submoduleFolder(level.checkout, submodulePath)
  const checkout = await inspectSubmoduleCheckout(folder)
  const name = platformPathFor('posix').normalize(`${level.prefix}${submodulePath}`)
  if (checkout === null) {
    return (await folderHoldsSomething(folder)) ? { kind: 'held' as const, name } : null
  }
  const index = await readSubmoduleIndex(folder)
  const submodule: CheckedOutSubmodule = {
    path: name,
    folder,
    checkout,
    // Its repository is deleted with the worktree unless it is kept somewhere else.
    ownsRepository: level.removed.some((outer) => isBelow(checkout.gitDir, outer)),
    marked: index.marked,
    trackedFolders: index.trackedFolders,
  }
  const nested = index.submodulePaths
  if (nested.length === 0) return { kind: 'checked-out' as const, submodule, below: null }
  if (level.depth >= MAX_SUBMODULE_DEPTH) {
    throw new Error(`Submodule ${name} has submodules nested deeper than can be checked.`)
  }
  const below: WalkLevel = {
    ...level,
    checkout: folder,
    paths: nested,
    prefix: `${name}/`,
    depth: level.depth + 1,
  }
  return { kind: 'checked-out' as const, submodule, below }
}

/**
 * The submodules checked out under `top` at every depth, the deepest first, so the innermost one
 * is named. It reads one depth at a time, every checkout's submodules there under one limit, so
 * nested submodules do not multiply the processes running at once.
 */
async function submodulesAt(top: WalkLevel) {
  const depths: CheckedOutSubmodule[][] = []
  const held: string[] = []
  let levels: readonly WalkLevel[] = [top]
  while (levels.length > 0) {
    const reads = levels.flatMap((level) =>
      level.paths.map((submodulePath) => ({ level, submodulePath })),
    )
    const found = await mapWithConcurrency(reads, SUBMODULE_READ_CONCURRENCY, (read) =>
      readSubmodule(read.level, read.submodulePath),
    )
    const checkedOut = found.flatMap((entry) => (entry?.kind === 'checked-out' ? [entry] : []))
    held.push(...found.flatMap((entry) => (entry?.kind === 'held' ? [entry.name] : [])))
    depths.push(checkedOut.map((entry) => entry.submodule))
    levels = checkedOut.flatMap((entry) => (entry.below ? [entry.below] : []))
  }
  return { submodules: depths.reverse().flat(), held }
}

/**
 * The `modules` folders removing the worktree deletes: its own Git directory's, and those of the
 * checked-out submodules whose repositories go with it and are not already in it, such as one
 * kept inside its own folder (`A/.git`).
 */
function modulesRoots(gitDir: string, submodules: readonly CheckedOutSubmodule[]) {
  const modules = platformPath().join(gitDir, 'modules')
  const roots: ModulesRoot[] = [{ gitDir, prefix: '' }]
  for (const submodule of submodules) {
    if (!submodule.ownsRepository || isBelow(submodule.checkout.gitDir, modules)) continue
    roots.push({ gitDir: submodule.checkout.gitDir, prefix: `${submodule.path}/` })
  }
  return roots
}

const NONE = {
  submodules: [],
  held: [],
  notCheckedOut: [],
  trackedFolders: [],
  modulesFolder: false,
} as const

/**
 * Whether removing the worktree would delete a submodule's checkout, folder or repository, or a
 * `modules` folder, which Git refuses a worktree for even when it holds no repository.
 */
function hasSubmodules(walk: SubmoduleWalk) {
  const { submodules, held, notCheckedOut } = walk
  return submodules.length > 0 || held.length > 0 || notCheckedOut.length > 0 || walk.modulesFolder
}

/**
 * The submodules checked out in a worktree at every depth, the deepest first, those with no
 * checkout Git can read whose folder holds something (`held`), and the submodule repositories
 * that go with it and none of them uses (`modulesRoots`). `readable` is false when some
 * checkout or repository could not be read: its work cannot be vouched for, so removal keeps the
 * worktree (`UNREADABLE_SUBMODULES`). `checkout` is false for a folder Git cannot read as one.
 */
async function checkedOutSubmodules(worktreePath: string) {
  try {
    const [index, gitDir] = await Promise.all([
      readSubmoduleIndex(worktreePath).catch(() => null),
      checkoutGitDir(worktreePath).catch(() => null),
    ])
    // A folder Git cannot read as a checkout has none of its own: Git decides on its own.
    if (gitDir === null && (index === null || index.submodulePaths.length === 0)) {
      return { ...NONE, readable: true, checkout: false }
    }
    if (gitDir === null) throw new Error('The worktree has no Git directory to read.')
    // An index that cannot be read may name submodules: what they hold is not vouched for.
    if (index === null) throw new Error("The worktree's index could not be read.")
    const paths = index.submodulePaths
    const root = paths.length === 0 ? null : await checkoutRoot(worktreePath)
    const { submodules, held } = root
      ? await submodulesAt({ checkout: root, paths, removed: [root, gitDir], prefix: '', depth: 1 })
      : NONE
    const used = new Set(submodules.map((submodule) => submodule.checkout.gitDir))
    const notCheckedOut = await repositoriesNotCheckedOut(modulesRoots(gitDir, submodules), used)
    const { trackedFolders } = index
    const modulesFolder = await withFileSystem((fs) =>
      fs.lstat(platformPath().join(gitDir, 'modules')),
    ).then(
      () => true,
      () => false,
    )
    const found = { submodules, held, notCheckedOut, trackedFolders, modulesFolder }
    return { ...found, readable: true, checkout: true }
  } catch {
    return { ...NONE, readable: false, checkout: true }
  }
}

type SubmoduleWalk = Awaited<ReturnType<typeof checkedOutSubmodules>>

/** Why a worktree whose submodules could not all be read is kept. */
const UNREADABLE_SUBMODULES =
  'Its submodules could not be checked, so removing it could lose their work.'

/**
 * Why a submodule repository no checkout uses keeps the worktree. Its folder may still hold edits
 * that nothing reads, such as after a checkout of a commit without it, so its work is not vouched
 * for, whatever its commits: as Git, removal keeps it unless the person forces it.
 */
function notCheckedOutSentence(name: string) {
  return `Submodule ${name} is no longer checked out. Check it out, or force-remove to discard it.`
}

/**
 * Why a worktree's submodules keep it, or null. `git worktree remove` refuses every worktree that
 * has a submodule checked out or a submodule repository, whatever is in it, so removal checks
 * them here and then forces Git: what a checked-out one holds that it would delete
 * (`checkedOutSubmoduleRefusal`), and any submodule repository no checkout uses. Git is forced
 * only when every repository it deletes is a checked-out one found clean. What cannot be read
 * keeps the worktree.
 */
async function submoduleWorkRefusal(worktreePath: string, walk: SubmoduleWalk) {
  if (!walk.readable) return worktreeFailure('dirty-worktree', UNREADABLE_SUBMODULES)
  if (!hasSubmodules(walk)) return ownFolderRefusal(worktreePath, walk)
  const unreadable = () => worktreeFailure('dirty-worktree', UNREADABLE_SUBMODULES)
  const refusals = await mapWithConcurrency(walk.submodules, SUBMODULE_READ_CONCURRENCY, (one) =>
    checkedOutSubmoduleRefusal(one).catch(unreadable),
  )
  // The first in the walk's order, deepest first, whichever was read first.
  const refusal = refusals.find((found) => found !== null)
  if (refusal) return refusal
  const [held] = walk.held
  if (held !== undefined) return heldFolderRefusal(held)
  const [notCheckedOut] = walk.notCheckedOut
  if (notCheckedOut) {
    return worktreeFailure('dirty-worktree', notCheckedOutSentence(notCheckedOut.name))
  }
  // Last, so a submodule left in such a folder is named as one no longer checked out.
  return ownFolderRefusal(worktreePath, walk)
}

/**
 * Why a repository in a folder the worktree tracks files in or ignores keeps it, or null; checked
 * with or without submodules (`folderRepositoryRefusal`). A folder Git cannot read as a checkout
 * has no folders of its own to look in.
 */
function ownFolderRefusal(worktreePath: string, walk: SubmoduleWalk) {
  if (!walk.checkout) return null
  const unreadable = hasSubmodules(walk) ? UNREADABLE_SUBMODULES : UNREADABLE_FOLDERS
  return folderRepositoryRefusal(worktreePath, walk.trackedFolders, unreadable)
}

/** Why a worktree is kept: uncommitted work in it, or what its submodules hold. Null when nothing. */
export async function keptWorkRefusal(worktreePath: string) {
  return (
    (await uncommittedWorkRefusal(worktreePath)) ??
    (await submoduleWorkRefusal(worktreePath, await checkedOutSubmodules(worktreePath)))
  )
}

/** Whether Git has locked the worktree (`git worktree lock`), which it records in its Git directory. */
function isLocked(worktreePath: string) {
  return checkoutGitDir(worktreePath).then(
    (gitDir) =>
      withFileSystem((fs) => fs.lstat(platformPath().join(gitDir, 'locked'))).then(
        () => true,
        () => false,
      ),
    () => false,
  )
}

/**
 * What `git worktree remove` is told for a removal, or why the worktree is kept.
 *
 * Git has no flag that ignores a lock but keeps changes, and it refuses every worktree with a
 * submodule checked out unless forced. So for a lock-only force, and for a worktree with a
 * submodule, the changes are checked here, under the mutation lock and just before the forced
 * remove. A worktree with a submodule gets the flag once: enough for the submodules, and a lock
 * still refuses it. A lock-only force gives it twice, which Git requires for a locked worktree,
 * only for a worktree Git has locked: for any other it is a removal like one not forced.
 *
 * An explicit force (force without lockOnly) never reaches this check: `removeGitWorktree` gives
 * it the flag twice itself, without loading this module, so it works on an install that cannot.
 */
export async function checkWorktreeRemoval(
  worktreePath: string,
  payload: GitWorktreeRemovePayload,
) {
  const walk = await checkedOutSubmodules(worktreePath)
  // Unread submodules are not vouched for: kept, with the sentence Settings and validate give.
  if (!walk.readable) {
    return { refusal: worktreeFailure('dirty-worktree', UNREADABLE_SUBMODULES), force: [] }
  }
  const pastLock = payload.force === true && (await isLocked(worktreePath))
  const noSubmodules = !hasSubmodules(walk)
  // No force: Git is asked only when no folder of the worktree holds a repository of its own.
  if (!pastLock && noSubmodules) {
    const folder = await ownFolderRefusal(worktreePath, walk)
    // Uncommitted changes named first, as validate and Settings name them.
    const refusal = folder && ((await uncommittedWorkRefusal(worktreePath)) ?? folder)
    return { refusal, force: [] }
  }
  const refusal =
    (await uncommittedWorkRefusal(worktreePath)) ?? (await submoduleWorkRefusal(worktreePath, walk))
  return { refusal, force: pastLock ? ['--force', '--force'] : ['--force'] }
}

/**
 * What Remove would refuse a worktree with for its submodules' work, from the same check, or
 * null: uncommitted work inside one, read in the submodule whatever the project's ignore settings
 * say, or commits only its repository holds. The Settings > Worktrees list asks it, so it never
 * calls a worktree safe that Remove then refuses, and it names the submodule even when the
 * project has changes of its own, which removal reports first.
 */
export function submoduleRemovalRefusal(worktreePath: string) {
  return checkedOutSubmodules(worktreePath)
    .then((walk) => submoduleWorkRefusal(worktreePath, walk))
    .then(
      (refusal) => refusal?.message ?? null,
      // A worktree whose submodules cannot be read is kept, as removal keeps it.
      () => UNREADABLE_SUBMODULES,
    )
}

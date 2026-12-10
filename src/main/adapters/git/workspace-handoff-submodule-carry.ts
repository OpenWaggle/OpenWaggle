import { GIT_LOCAL_MUTATION_CHILD_LIMIT_MS } from '../../services/git/git-mutation-bounds'
import { workspaceTrees } from './workspace-handoff-git'
import {
  type CarriedSubmodule,
  isCarried,
  readSnapshotSubmodules,
} from './workspace-handoff-manifest'
import {
  checkoutGitDir,
  checkoutRoot,
  inspectSubmoduleCheckout,
  moduleGitDir,
  type SubmoduleCheckout,
  submoduleFolder,
  submoduleGit,
} from './workspace-handoff-submodule-state'

/** One submodule a handoff carries, and where it goes in the target. */
export interface SubmoduleCarry {
  readonly entry: CarriedSubmodule
  /** The submodule's folder in the target. */
  readonly folder: string
  /** The checkout the target has there before the apply, or null when the apply creates one. */
  readonly target: SubmoduleCheckout | null
  /** The target checkout's own Git directory. */
  readonly parentGitDir: string
  /** Where a checkout the apply creates keeps its repository: under the target's `modules`. */
  readonly moduleDir: string
}

/** How far the apply of one carry got, which is what its undo takes back. */
export interface CarryProgress {
  readonly carry: SubmoduleCarry
  /** The apply created the submodule's repository and checkout. */
  created: boolean
  /** The apply moved a checkout the target already had to the handoff's commit. */
  moved: boolean
  /** The submodule's own index patch was written whole. */
  index: boolean
  /** The submodule's own worktree patch was written whole. */
  worktree: boolean
}

/**
 * No Git in a submodule reaches the network: a missing object of a partial clone is an error
 * instead of a download, and nothing waits for a password.
 */
const OFFLINE = { GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }

/**
 * Runs Git in a carried submodule's folder, stopped at the limit of a local Git mutation so a
 * filter that waits (an LFS download) ends as a refusal. Answers its output, or throws a
 * sentence that names the submodule.
 */
export async function carryGit(
  carry: Pick<SubmoduleCarry, 'entry' | 'folder'>,
  args: string[],
  operation: string,
) {
  const result = await submoduleGit(carry.folder, args, {
    env: OFFLINE,
    timeoutMs: GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  })
  if (result.code === 0) return result.stdout.trim()
  const reason = result.timedOut
    ? 'Git did not finish in time and was stopped. A filter or a download may be waiting.'
    : result.stderr.trim() || 'Git returned an error.'
  throw new Error(`${operation} submodule ${carry.entry.path} failed: ${reason}`)
}

/**
 * Moves a checkout the target already had from one commit to another with `read-tree`, which runs
 * no `post-checkout` hook and stops when a file holds something else than `from` has. The index
 * is refreshed first: a file a patch wrote reads as changed until its size and time are read.
 */
export async function moveCheckout(
  carry: Pick<SubmoduleCarry, 'entry' | 'folder'>,
  move: { readonly from: string; readonly to: string },
  operation: string,
) {
  await submoduleGit(carry.folder, ['update-index', '-q', '--refresh'], { env: OFFLINE })
  await carryGit(
    carry,
    ['read-tree', '-m', '-u', '--no-recurse-submodules', move.from, move.to],
    operation,
  )
}

/** The carried submodules of a snapshot, each with what the target has at its path now. */
export async function planSubmoduleCarries(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
}) {
  const carried = (await readSnapshotSubmodules(input.projectPath, input.snapshotRef)).filter(
    isCarried,
  )
  if (carried.length === 0) return []
  const [root, parentGitDir] = await Promise.all([
    checkoutRoot(input.workingPath),
    checkoutGitDir(input.workingPath),
  ])
  return Promise.all(
    carried.map(async (entry) => {
      const folder = submoduleFolder(root, entry.path)
      const carry: SubmoduleCarry = {
        entry,
        folder,
        target: await inspectSubmoduleCheckout(folder),
        parentGitDir,
        moduleDir: moduleGitDir(parentGitDir, entry.moduleName ?? entry.path),
      }
      return carry
    }),
  )
}

async function treeOf(folder: string, revision: string) {
  const tree = await submoduleGit(folder, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${revision}^{tree}`,
  ])
  return tree.code === 0 ? tree.stdout.trim() : null
}

/**
 * Whether the checkout in `folder` is the submodule as its snapshot holds it: at the same commit,
 * with the same index and the same files. This is the comparison a handoff makes of the project,
 * made inside the submodule.
 */
export async function submoduleMatchesSeed(folder: string, entry: CarriedSubmodule) {
  const checkout = await inspectSubmoduleCheckout(folder)
  if (checkout?.head !== entry.head) return false
  const [seedIndexTree, seedWorktreeTree] = await Promise.all([
    treeOf(folder, `${entry.seed.commit}^1`),
    treeOf(folder, entry.seed.commit),
  ])
  if (seedIndexTree === null || seedWorktreeTree === null) return false
  const current = await workspaceTrees(folder)
  return current.indexTree === seedIndexTree && current.worktreeTree === seedWorktreeTree
}

/** Whether every carried submodule is already in the target as its snapshot holds it. */
export async function submodulesCarried(carries: readonly SubmoduleCarry[]) {
  const matches = await Promise.all(
    carries.map((carry) => submoduleMatchesSeed(carry.folder, carry.entry)),
  )
  return matches.every(Boolean)
}

/**
 * Refuses, before anything is written, a carry into a submodule the target has checked out with
 * edits of its own: the handoff would have to merge into them or discard them.
 */
export function assertCarriesFitTarget(carries: readonly SubmoduleCarry[]) {
  for (const { entry, target } of carries) {
    if (target !== null && (target.dirty || target.head === null)) {
      throw new Error(
        `Submodule ${entry.path} has changes of its own in the target Workspace, so the handoff cannot carry it there.`,
      )
    }
  }
}

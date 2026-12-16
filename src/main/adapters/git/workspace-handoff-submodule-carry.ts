import { namedSubmodule } from './workspace-handoff-submodule-refusal'
import { GIT_LOCAL_MUTATION_CHILD_LIMIT_MS } from '../../services/git/git-mutation-bounds'
import { workspaceTrees } from './workspace-handoff-git'
import { hiddenEditsInPlace, planHiddenEdits } from './workspace-handoff-hidden-edits'
import { type IndexFlags, indexFlagsInPlace, planIndexFlags } from './workspace-handoff-index-flags'
import { refreshIndexOf, writeLfsFiles } from './workspace-handoff-lfs'
import { WITHOUT_LFS_DOWNLOADS } from './workspace-handoff-lfs-downloads'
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
import { treeChanges, writesRegularFile } from './workspace-handoff-tree-files'

/** One submodule a handoff carries, and where it goes in the target. */
export interface SubmoduleCarry {
  readonly entry: CarriedSubmodule
  /** The target Workspace's folder, as the handoff names it. */
  readonly workspace: string
  /** The submodule's folder in the target. */
  readonly folder: string
  /** The checkout the target has there before the apply, or null when the apply creates one. */
  readonly target: SubmoduleCheckout | null
  /** The target checkout's own Git directory. */
  readonly parentGitDir: string
  /** Where a checkout the apply creates keeps its repository: under the target's `modules`. */
  readonly moduleDir: string
  /**
   * What the target's checkout holds that no tree shows, read before the apply writes; absent
   * where nothing has read it, and for a checkout the apply creates.
   */
  readonly hidden?: CarryHidden
  /**
   * The names of the LFS objects the apply copies into the repository the target already has,
   * which did not have them; absent where there are none, and for a repository the apply creates.
   */
  readonly lfsObjects?: readonly string[]
}

/** The part of a submodule's checkout that its trees do not show, as it was before an apply. */
export interface CarryHidden {
  /** The index flags the checkout had. */
  readonly flags: IndexFlags
  /** The files the apply gives the bytes of an edit Git is told not to look at. */
  readonly edits: readonly string[]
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
  /** The apply reached the edits Git is told not to look at and the index flags. */
  hidden: boolean
}

/**
 * No Git in a submodule reaches the network: a missing object of a partial clone is an error
 * instead of a download, and nothing waits for a password.
 */
const OFFLINE = { GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }

/** What a refusal says when Git was stopped at the limit instead of failing on its own. */
export const STOPPED =
  'Git did not finish in time and was stopped. A filter or a download may be waiting.'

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
  const reason = result.timedOut ? STOPPED : result.stderr.trim() || 'Git returned an error.'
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
    [
      ...WITHOUT_LFS_DOWNLOADS,
      'read-tree',
      '-m',
      '-u',
      '--no-recurse-submodules',
      move.from,
      move.to,
    ],
    operation,
  )
  // Git wrote the files kept with LFS as their pointers, so that nothing was downloaded.
  const written = (await treeChanges(carry.folder, move.from, move.to)).filter(writesRegularFile)
  const given = await writeLfsFiles(
    carry.folder,
    written.map((change) => ({ path: change.path, blob: change.newObject })),
  )
  // `read-tree` left the index knowing these files as their pointers.
  await refreshIndexOf(
    carry.folder,
    given.map((file) => file.path),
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
        workspace: input.workingPath,
        folder,
        target: await inspectSubmoduleCheckout(
          folder,
          await namedSubmodule(entry.path, 'target', input.workingPath),
        ),
        parentGitDir,
        moduleDir: moduleGitDir(parentGitDir, entry.moduleName ?? entry.path),
      }
      return carry
    }),
  )
}

/** The tree of `revision` in the repository at `folder`, or null when it has no such commit. */
export async function treeOf(folder: string, revision: string) {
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
  if (current.indexTree !== seedIndexTree || current.worktreeTree !== seedWorktreeTree) return false
  // The index's flags and the edits Git is told not to look at change none of these trees.
  const snapshot = { projectPath: folder, workingPath: folder, snapshotRef: entry.seed.commit }
  const [flags, hidden] = await Promise.all([planIndexFlags(snapshot), planHiddenEdits(snapshot)])
  return indexFlagsInPlace(flags) && hiddenEditsInPlace(hidden)
}

/** Whether every carried submodule is already in the target as its snapshot holds it. */
export async function submodulesCarried(carries: readonly SubmoduleCarry[]) {
  const matches = await Promise.all(
    carries.map((carry) => submoduleMatchesSeed(carry.folder, carry.entry)),
  )
  return matches.every(Boolean)
}
